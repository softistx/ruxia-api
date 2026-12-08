import {
  type AgentObserver,
  estimateTokens,
  runAgent,
  toolSpec,
} from "@softistx/ai-core";
import { summarizeWith } from "@softistx/ai-memory";
import { ObjectId } from "mongodb";
import {
  type AttachmentPart,
  isVoice,
  readerOf,
  transcriptsOf,
  voiceIssues,
} from "@/modules/attachments";
import {
  effectiveHeat,
  evolvesOf,
  expandMacros,
  heatOf,
  isRoleplay,
  matureModelFiltered,
  promptOf,
  replyLengthOf,
  roleplayReminder,
} from "@/modules/personas";
import type { PersonaDocument } from "@/modules/personas/models";
import type { Viewer } from "../../../auth/viewer";
import type { Throttle } from "../../../limits/throttle";
import type { Background } from "../../../shared/background";
import { invalidInput, unavailable } from "../../../shared/errors";
import { anySexualMinorContent } from "../../../shared/minors";
import { skillsBlock } from "../../skills/skills.rules";
import { PROPOSAL_TTL_MS } from "../conversations.actions.utils";
import {
  cappedSearches,
  type ModelAdapters,
  withoutThinking,
  withPromptNote,
  withReplyLength,
  withRoleplay,
  withSamplers,
} from "../conversations.adapters";
import {
  limitedSend,
  minorContent,
  modelPlayMode,
  personaUnavailable,
} from "../conversations.errors";
import { withoutMemberThoughts } from "../conversations.history.utils";
import type {
  ConversationArtifacts,
  ConversationAttachments,
  ConversationBudgets,
  ConversationMcp,
  ConversationMemory,
  ConversationModels,
  ConversationNicknames,
  ConversationPersonas,
  ConversationProjects,
} from "../conversations.integrity";
import { recorder } from "../conversations.recorder";
import { stageFor } from "../conversations.relationship.rules";
import { searchesAtProvider, systemOf } from "../conversations.rules";
import {
  type ConversationsRuntime,
  ShutdownError,
} from "../conversations.runtime";
import { kitOf, type RunKit } from "../conversations.tools";
import { isPersonaMissing } from "../conversations.utils";
import type { WebSearchTools } from "../conversations.web-search";
import type { ConversationDocument, MessageDocument } from "../models";
import type { ActionsService } from "./actions.service";
import type { ConversationsService } from "./conversations.service";
import type { IdleService } from "./idle.service";
import type { MessagesService } from "./messages.service";
import type { RelationshipService } from "./relationship.service";
import { RunEndService, type Started } from "./run-end.service";
import type { RunMessagesService } from "./run-messages.service";
import type { SkillsChosen, SkillUseService } from "./skill-use.service";
import type { TitlesService } from "./titles.service";

// What the runs need, every one passed by the registry (never defaulted).
export interface RunStartDeps {
  conversations: Pick<ConversationsService, "find">;
  messages: Pick<MessagesService, "path" | "context">;
  runMessages: Pick<
    RunMessagesService,
    "insertExchange" | "finalise" | "ofRun" | "release" | "keepHeard"
  >;
  titles: Pick<TitlesService, "name">;
  relationship: Pick<RelationshipService, "afterReply">;
  skillUse: Pick<SkillUseService, "choose" | "record" | "requireForced">;
  actions: Pick<ActionsService, "outcomes">;
  models: ConversationModels;
  budgets: ConversationBudgets;
  personas: ConversationPersonas;
  nicknames: ConversationNicknames;
  adapters: ModelAdapters;
  webSearch: WebSearchTools;
  attachments: Pick<
    ConversationAttachments,
    "expand" | "prepare" | "transcribe"
  >;
  memory: ConversationMemory;
  artifacts: ConversationArtifacts;
  projects: ConversationProjects;
  mcp: ConversationMcp;
  runtime: ConversationsRuntime;
  idle: Pick<IdleService, "require">;
  observers: readonly AgentObserver[];
  background: Background;
  sends: Throttle["sends"];
  // "Mode Play" (the Play Store app): no unfiltered model.
  play: boolean;
  warn: (message: string) => void;
  now: () => Date;
}

// What a send or a regenerate writes: the member's text under a parent, or the
// member's message that already exists.
export type Write =
  | {
      parentId: ObjectId | null;
      text: string;
      attachments?: readonly AttachmentPart[];
    }
  | { user: MessageDocument };

// The start path of a run, for one request: the checks, the claim, the
// messages written, the run launched, and its end written. `RunsService` is
// the operations that reach it.
export class RunStartService {
  constructor(
    private readonly deps: RunStartDeps,
    private readonly viewer: Viewer | null,
  ) {
    this.ender = new RunEndService(deps);
  }

  private readonly ender: RunEndService;

  private get actor() {
    if (!this.viewer) throw new Error("runs: an operation needs a viewer");
    return this.viewer;
  }

  // The send's first checks: its limit, the member's conversation, no answer
  // being written, and the budget: a send to a paid model is refused once the
  // month's spend has reached it (`modelId` is the model asked for, else the
  // conversation's). An unknown model is left to the exchange to refuse.
  async admit(conversationId: string, modelId?: string) {
    const { sends, conversations, idle, models, budgets } = this.deps;
    await limitedSend(sends(this.actor.id));
    const conversation = await conversations.find(conversationId);
    await idle.require(conversation);
    const provider = await models.providerOf(modelId ?? conversation.modelId);
    if (provider !== undefined) await budgets.requireWithin(provider);
    return conversation;
  }

  // The model and the persona checked, the run claimed, the messages written
  // and the run launched.
  async exchange(
    conversation: ConversationDocument,
    write: Write,
    modelOverride?: string,
    // The skills the member forces on this message (already checked).
    forcedSkillIds: readonly string[] = [],
  ) {
    const { conversations, runMessages, models } = this.deps;
    const modelId = modelOverride ?? conversation.modelId;
    const model = await models.requireAvailable(modelId);
    const persona = await this.persona(conversation);
    // The team may have switched mature personas off since the conversation
    // began, or the member never confirmed being an adult.
    await this.deps.personas.requireOpenable(persona);
    // An administrator may unmark the model after the persona was made: a
    // mature persona never runs on a filtered one.
    if (persona.mature && !(await models.unfiltered(modelId))) {
      throw matureModelFiltered();
    }
    if (this.deps.play && (await models.unfiltered(modelId))) {
      throw modelPlayMode();
    }
    // A voice message is heard before anything is claimed or written; its
    // words are the member's text for the checks below.
    const sent = await this.heard(persona, write);
    // The legal floor: a message that pairs sexual content with a minor never
    // reaches a model, whatever the persona.
    if (
      anySexualMinorContent([
        ...("text" in sent ? [sent.text] : []),
        ...("text" in sent ? transcriptsOf(sent.attachments ?? []) : []),
        persona.tagline,
        persona.description,
        persona.scenario,
        persona.greeting,
        conversation.scenario,
      ])
    ) {
      throw minorContent();
    }
    // A PDF for a model that cannot read documents becomes text, or the send
    // is refused, before anything is claimed or written.
    await this.deps.attachments.prepare(
      "user" in sent ? sent.user.parts : (sent.attachments ?? []),
      readerOf(model),
    );
    // The run is claimed before the exchange is written: from the insert on
    // another send that reads this `activeRunId` must find it held, not stale.
    const assistantId = new ObjectId();
    const runId = String(assistantId);
    this.claim(runId);
    try {
      const { user, assistant } = await runMessages.insertExchange({
        conversation,
        modelId,
        assistantId,
        spoken: this.spoken(persona, sent),
        ...sent,
      });
      const exchange = {
        conversation,
        user,
        assistant,
        model,
        first:
          "text" in write &&
          conversation.activeLeafId === null &&
          conversation.title === null,
        roleplay: isRoleplay(persona),
        relationship: evolvesOf(persona)
          ? {
              char: persona.name,
              user: await this.deps.nicknames.userNameFor(String(persona._id)),
              start: persona.relationshipStart,
            }
          : null,
        forcedSkillIds,
      };
      await this.launchOrFail(exchange, persona);
      return {
        runId,
        userMessage: user,
        reply: (await runMessages.ofRun(runId)) ?? assistant,
        conversation: await conversations.find(String(conversation._id)),
      };
    } finally {
      this.deps.runtime.unclaim(runId);
    }
  }

  // A voice message is for a companion's conversation: an assistant's refuses
  // it (422 `attachments.errors.not-attachable`, on its id). Each one is given
  // its words by the speech-to-text port; its refusals stop the send.
  private async heard(persona: PersonaDocument, write: Write): Promise<Write> {
    if ("user" in write) return write;
    const files = write.attachments ?? [];
    const issues = voiceIssues(files, persona.type === "companion");
    if (issues.length > 0) throw invalidInput(issues);
    return {
      ...write,
      attachments: await this.deps.attachments.transcribe(files),
    };
  }

  // Whether the reply is read aloud: a companion's answer to a message that
  // carried a voice message (voice answers voice).
  private spoken(persona: PersonaDocument, write: Write) {
    const parts =
      "user" in write ? write.user.parts : (write.attachments ?? []);
    return persona.type === "companion" && parts.some(isVoice);
  }

  // Launches the run; when that throws nothing is running, so the reply ends
  // FAILED rather than STREAMING for ever, with the conversation released.
  private async launchOrFail(exchange: Started, persona: PersonaDocument) {
    try {
      await this.launch(exchange, persona);
    } catch (error) {
      await this.ender.end(exchange, undefined, [], undefined, error);
    }
  }

  // Holds the run for this process; a server going down refuses it (503).
  private claim(runId: string) {
    try {
      this.deps.runtime.claim(runId);
    } catch (error) {
      if (error instanceof ShutdownError) throw unavailable();
      throw error;
    }
  }

  // The context folded to the model's window, the run over its kit (`kitOf`:
  // memory, project, MCP and web search, counted in the system prompt's room),
  // and the run handed to the runtime under the viewer's id. The kit's MCP
  // connections close once the run ended, or at once when it never started.
  private async launch(exchange: Started, persona: PersonaDocument) {
    const { messages, adapters } = this.deps;
    const { conversation, user, assistant, model } = exchange;
    const adapter = withSamplers(
      cappedSearches(adapters, model, searchesAtProvider(model, persona)),
      model,
    );
    const path = await messages.path(conversation, user._id);
    // The skills this reply applies, recorded on the reply before it streams.
    const chosen = await this.deps.skillUse.choose({
      conversation,
      persona,
      text: user.searchText,
      forcedIds: exchange.forcedSkillIds ?? [],
    });
    await this.deps.skillUse.record(assistant, chosen.used);
    const kit = await kitOf(this.deps, {
      conversation,
      persona,
      model,
      path,
      messageId: assistant._id,
      locale: this.actor.locale,
    });
    try {
      await this.run(exchange, persona, { adapter, path, kit, chosen });
    } catch (error) {
      await kit.close();
      throw error;
    }
  }

  private async run(
    exchange: Started,
    persona: PersonaDocument,
    started: {
      adapter: ReturnType<ModelAdapters["adapterFor"]>;
      path: MessageDocument[];
      kit: RunKit;
      chosen: SkillsChosen;
    },
  ) {
    const { messages, attachments, runtime, observers } = this.deps;
    const { assistant, model, conversation } = exchange;
    // A send that outlived the shutdown's wait fails here, before the context
    // call (a model call), instead of after it.
    if (runtime.stopped()) throw new ShutdownError();
    const { adapter, path, kit } = started;
    const { tools } = kit;
    const userName = await this.deps.nicknames.userNameFor(String(persona._id));
    const unfiltered = await this.deps.models.unfiltered(model.id);
    // The stage the relationship stands at (null: it does not evolve) and
    // the intimacy level it lets through (null: none, the stage block alone).
    const stage = stageFor(conversation, persona);
    const heat =
      persona.mature === true && unfiltered
        ? effectiveHeat(heatOf(persona), stage)
        : null;
    const base = {
      systemPrompt: promptOf(
        persona,
        userName,
        conversation.scenario,
        unfiltered,
        { stage, now: this.deps.now() },
      ),
      locale: this.actor.locale,
      memory: kit.facts,
      project: kit.instructions,
      skills: skillsBlock(started.chosen.skills),
    };
    const blocks = systemOf({ ...base, summary: null });
    // A roleplay character does not see the member's ((thoughts)).
    const seen = isRoleplay(persona) ? withoutMemberThoughts(path) : path;
    const context = await messages.context(seen, {
      window: model.contextWindow,
      systemTokens: estimateTokens(
        [
          ...blocks.map((block) => block.text),
          JSON.stringify(tools.map(toolSpec)),
        ].join("\n"),
      ),
      summarize: summarizeWith(adapter),
      expand: (lists) => attachments.expand(lists, readerOf(model)),
      preface: await this.deps.actions.outcomes(path),
    });
    // Inside the reply length's wrapper, so the note follows its instruction.
    const noted = withPromptNote(
      isRoleplay(persona)
        ? withRoleplay(
            adapter,
            expandMacros(
              roleplayReminder(
                heat !== null,
                replyLengthOf(persona),
                heat,
                model.promptNote,
                stage,
              ),
              {
                char: persona.name,
                user: userName,
              },
            ),
            { user: userName, char: persona.name },
          )
        : adapter,
      model.promptNote,
    );
    const run = runAgent({
      model: withReplyLength(
        // A companion's reply is short and fast: no thinking.
        persona.type === "companion" ? withoutThinking(noted, model) : noted,
        replyLengthOf(persona),
      ),
      system: systemOf({ ...base, summary: context.summary }),
      messages: context.messages,
      tools,
      proposalTtlMs: PROPOSAL_TTL_MS,
      observers: [...observers, kit.observer],
      now: () => this.deps.now().getTime(),
    });
    const recorded = recorder(
      run,
      async (result, events, reason, untrusted, thrown) => {
        try {
          await this.ender.end(
            exchange,
            result,
            events,
            reason,
            undefined,
            untrusted,
            thrown,
          );
        } finally {
          await kit.close();
        }
      },
    );
    if (
      !(await runtime.start(String(assistant._id), recorded, this.actor.id))
    ) {
      await recorded.abandon();
    }
  }

  // The persona's own words and voice; once it is someone else's PRIVATE one
  // the conversation stays readable and cannot continue.
  private async persona(conversation: ConversationDocument) {
    try {
      return await this.deps.personas.findIncludingDeleted(
        String(conversation.personaId),
      );
    } catch (error) {
      if (isPersonaMissing(error)) throw personaUnavailable();
      throw error;
    }
  }
}
