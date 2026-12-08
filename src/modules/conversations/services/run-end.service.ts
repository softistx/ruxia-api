import { type AgentEvent, type AgentResult, AiError } from "@softistx/ai-core";
import { ObjectId } from "mongodb";
import type { Background } from "../../../shared/background";
import type { RelationshipStage } from "../../personas";
import { proposalsIn } from "../conversations.actions.utils";
import type {
  ConversationBudgets,
  ConversationModels,
} from "../conversations.integrity";
import { finishOf, screened } from "../conversations.rules";
import { FINALISE_FAILED, INTERRUPTED } from "../conversations.run-codes";
import { ShutdownError } from "../conversations.runtime";
import { joinedText, runErrorLine } from "../conversations.utils";
import type { ConversationDocument, MessageDocument } from "../models";
import type { RelationshipService } from "./relationship.service";
import type { Finish, RunMessagesService } from "./run-messages.service";
import type { TitlesService } from "./titles.service";

export type Model = Awaited<ReturnType<ConversationModels["requireAvailable"]>>;

// What one send wrote and runs: the finalise reads it back.
export interface Started {
  conversation: ConversationDocument;
  user: MessageDocument;
  assistant: MessageDocument;
  model: Model;
  // The conversation's first exchange: its end names the conversation.
  first: boolean;
  // A roleplay persona: the member's ((thoughts)) stay out of the title call.
  roleplay: boolean;
  // A companion whose relationship evolves: the names the judge reads under
  // and the stage a conversation without one starts at; null otherwise.
  relationship: {
    char: string;
    user: string;
    start: RelationshipStage;
  } | null;
  // The skills the member forced on the message (checked when sent).
  forcedSkillIds?: readonly string[];
}

// What the end of a run needs.
export interface RunEndDeps {
  runMessages: Pick<RunMessagesService, "finalise" | "release">;
  titles: Pick<TitlesService, "name">;
  budgets: Pick<ConversationBudgets, "checkAlert">;
  relationship: Pick<RelationshipService, "afterReply">;
  background: Background;
  warn: (message: string) => void;
}

// The end of a run, for one request: its answer written once, the
// conversation named after its first exchange, and a run that cannot end
// released by hand.
export class RunEndService {
  constructor(private readonly deps: RunEndDeps) {}

  // Writes the answer's end once: conditional on STREAMING, so a stop and the
  // end of the run cannot both win. A thrown `error` (a failed start) is a
  // failure with its code. A failure's cause (that error, what the run's
  // iteration threw, or the result's error) is logged with `runErrorLine`,
  // never shown to the member. The actions the model proposed take an id of the
  // store's own and are stored with the message's end, in one transaction. The
  // first DONE exchange names the conversation. If the write fails, the message
  // and the conversation are released by hand: a run that cannot end never
  // leaves the conversation locked.
  async end(
    exchange: Started,
    result: AgentResult | undefined,
    events: readonly AgentEvent[],
    abortReason: unknown,
    error?: unknown,
    untrusted = false,
    // What a run's iteration threw: logged only, its code stays `finishOf`'s.
    thrown?: unknown,
  ) {
    const { runMessages, warn } = this.deps;
    const runId = String(exchange.assistant._id);
    try {
      const finish = screened(
        finishOf({
          result,
          events,
          model: exchange.model,
          abortReason,
          warn,
        }),
      );
      finish.untrusted = untrusted;
      if (error instanceof AiError) finish.errorCode = error.code;
      if (error instanceof ShutdownError) finish.errorCode = INTERRUPTED;
      const cause = error ?? thrown ?? result?.error;
      if (finish.status === "failed" && cause !== undefined) {
        warn(
          `run ${runId} (conversation ${String(exchange.conversation._id)}) failed ${finish.errorCode}: ${runErrorLine(cause)}`,
        );
      }
      const { parts, proposed } = proposalsIn(
        finish.parts,
        () => new ObjectId(),
      );
      finish.parts = parts;
      const ended = await runMessages.finalise(
        exchange.assistant,
        finish,
        proposed,
      );
      if (ended) this.afterEnd(exchange, finish);
    } catch (failure) {
      warn(
        `run ${runId}: the answer could not be written: ${(failure as Error).name}`,
      );
      await runMessages
        .release(runId, exchange.conversation._id, FINALISE_FAILED)
        .catch(() => warn(`run ${runId}: the conversation could not be freed`));
    }
  }

  // What follows a written end, in the background so it never slows or fails
  // the run's end: the member's 80 % alert (a free reply, cost 0, or one of
  // unknown price, null, cannot raise it) and, after the first DONE exchange,
  // the conversation's title.
  private afterEnd(exchange: Started, finish: Finish) {
    const { titles, budgets, relationship, background } = this.deps;
    if ((finish.cost ?? 0) > 0) {
      const { ownerId, createdAt } = exchange.assistant;
      background.run("budget alert", () =>
        budgets.checkAlert(ownerId, createdAt),
      );
    }
    if (exchange.relationship !== null && finish.status === "done") {
      background.run("relationship", () => relationship.afterReply(exchange));
    }
    if (exchange.first && finish.status === "done") {
      const reply = joinedText(finish.parts);
      background.run("title", () =>
        titles.name(exchange.conversation, {
          user: joinedText(exchange.user.parts),
          reply,
          roleplay: exchange.roleplay,
        }),
      );
    }
  }
}
