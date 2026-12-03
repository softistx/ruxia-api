import { addUsage, emptyUsage, generate, type Usage } from "@softistx/ai-core";
import type { Viewer } from "../../../auth/viewer";
import type { DraftLimit } from "../../../limits/ports";
import { invalid } from "../../../shared/errors";
import type { ModelAdapters } from "../../conversations";
import { textMessage } from "../../conversations/conversations.utils";
import type { ModelDocument } from "../../models";
import type { PersonaDocument, PersonaType } from "../models";
import {
  draftRepairMessage,
  draftSystemPrompt,
  draftUserMessage,
} from "../personas.draft.prompt";
import {
  answerText,
  CREATIVITY_PLANS,
  DRAFT_TOO_LONG,
  type Draft,
  type DraftCreativity,
  type DraftFields,
  descriptionAsk,
  draftFields,
  draftMaxTokens,
  draftTexts,
  type LooseDraft,
  parseDraft,
} from "../personas.draft.rules";
import {
  draftFailed,
  draftUnavailable,
  limitedDraft,
  matureModelFiltered,
} from "../personas.errors";
import type {
  DraftBudget,
  DraftModels,
  DraftSettings,
  DraftSpend,
} from "../personas.integrity";
import type { PersonaChecksService } from "./persona-checks.service";

export type GenerateDraftInput = {
  prompt: string;
  type: PersonaType;
  mature: boolean;
  creativity: DraftCreativity;
  // The draft the member is refining, with what to change.
  previousDraft?: LooseDraft | null | undefined;
  instruction?: string | null | undefined;
};

export type ImproveDraftInput = {
  personaId: string;
  instruction: string;
  creativity: DraftCreativity;
};

// What a draft is run with: its fields and the gates it must pass.
type Run = {
  type: PersonaType;
  mature: boolean;
  creativity: DraftCreativity;
  // The description length asked of the model, which sizes its token budget.
  descriptionAsk: number;
  user: string;
  // Everything the member wrote, for the legal floor.
  texts: string[];
};

// AI-assisted persona drafts: a model writes the fields of a persona from a
// description, refines a draft, or improves an existing persona. Nothing is
// saved: the member reads the draft and creates or updates the persona
// themselves, so a draft never sets mature, visibility, model, tools or media.
// A draft counts as one message of the member's spend and against a per-member
// limit, and a mature one passes the same gates as a mature persona.
export class DraftsService {
  constructor(
    private readonly models: DraftModels,
    private readonly settings: DraftSettings,
    private readonly budget: DraftBudget,
    private readonly spend: DraftSpend,
    private readonly drafts: (viewerId: string) => DraftLimit,
    private readonly adapters: ModelAdapters,
    private readonly checks: Pick<
      PersonaChecksService,
      "requireOpenable" | "requireNoMinorContent"
    >,
    // The persona the viewer owns (the update guard), for an improvement.
    private readonly editable: (id: string) => Promise<PersonaDocument>,
    private readonly viewer: Viewer | null,
    private readonly warn: (message: string) => void,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("personas: an operation needs a viewer");
    return this.viewer;
  }

  // A new draft from the member's description, or a refinement of the previous
  // draft with an instruction.
  async generate(input: GenerateDraftInput): Promise<Draft> {
    await limitedDraft(this.drafts(this.actor.id));
    const prompt = input.prompt.trim();
    const instruction = input.instruction?.trim() ?? "";
    const previous = input.previousDraft ?? null;
    if (prompt === "") {
      throw invalid([{ path: "prompt", code: "validation.errors.required" }]);
    }
    if (previous !== null && instruction === "") {
      throw invalid([
        { path: "instruction", code: "validation.errors.required" },
      ]);
    }
    const base = previous === null ? undefined : draftFields(previous);
    return this.run({
      type: input.type,
      mature: input.mature,
      creativity: input.creativity,
      descriptionAsk: descriptionAsk(base?.description.length ?? 0),
      user: draftUserMessage({
        locale: this.actor.locale,
        prompt,
        instruction,
        base: base && { fields: base, kind: "draft" },
      }),
      texts: [prompt, instruction, ...draftTexts(previous ?? {})],
    });
  }

  // A draft that improves a persona the viewer owns, from an instruction. The
  // persona's own mature flag decides the gates; it is never changed.
  async improve(input: ImproveDraftInput): Promise<Draft> {
    await limitedDraft(this.drafts(this.actor.id));
    const instruction = input.instruction.trim();
    if (instruction === "") {
      throw invalid([
        { path: "instruction", code: "validation.errors.required" },
      ]);
    }
    const persona = await this.editable(input.personaId);
    const fields: DraftFields = {
      name: persona.name,
      tagline: persona.tagline,
      age: persona.age,
      description: persona.description,
      scenario: persona.scenario ?? "",
      greeting: persona.greeting ?? "",
    };
    return this.run({
      type: persona.type,
      mature: persona.mature,
      creativity: input.creativity,
      descriptionAsk: descriptionAsk(fields.description.length),
      user: draftUserMessage({
        locale: this.actor.locale,
        instruction,
        base: { fields, kind: "persona" },
      }),
      texts: [instruction, ...draftTexts(fields)],
    });
  }

  private async run(run: Run): Promise<Draft> {
    if (run.mature) await this.checks.requireOpenable({ mature: true });
    this.checks.requireNoMinorContent(run.texts);
    const model = await this.modelFor(run.mature);
    await this.budget.requireWithin(model.provider);
    const draft = await this.ask(model, run);
    this.checks.requireNoMinorContent(draftTexts(draft));
    return draft;
  }

  // The generator: the administrators' choice, else the first unfiltered local
  // model; a mature draft needs an unfiltered one.
  private async modelFor(mature: boolean): Promise<ModelDocument> {
    const chosen = await this.settings.personaGeneratorModelId();
    let model: ModelDocument | null = null;
    if (chosen !== null) {
      try {
        model = await this.models.requireAvailable(chosen);
      } catch {
        this.warn("persona draft: the chosen generator is not available");
      }
    }
    model ??= await this.models.firstUnfiltered();
    if (model === null) throw draftUnavailable();
    if (mature && model.unfiltered !== true) {
      const unfiltered = await this.models.firstUnfiltered();
      if (unfiltered === null) throw matureModelFiltered();
      return unfiltered;
    }
    return model;
  }

  // The model call: strict JSON, one retry that feeds the problem back, then
  // `draft-failed`. The usage of every attempt counts once, as one message,
  // whatever the outcome; a failure is logged without any content.
  private async ask(model: ModelDocument, run: Run): Promise<Draft> {
    const adapter = this.adapters.adapterFor(model);
    const locale = this.actor.locale;
    const system = draftSystemPrompt({
      locale,
      type: run.type,
      mature: run.mature,
      creativity: run.creativity,
      descriptionAsk: run.descriptionAsk,
    });
    const messages = [textMessage("user", run.user)];
    let usage: Usage = emptyUsage();
    let called = false;
    let draft: Draft | null = null;
    try {
      for (let attempt = 1; draft === null && attempt <= 2; attempt += 1) {
        const result = await generate(adapter, {
          system: [{ text: system }],
          messages,
          temperature: CREATIVITY_PLANS[run.creativity].temperature,
          maxTokens: draftMaxTokens(run.descriptionAsk),
        }).catch((error: unknown) => {
          const code = (error as { code?: unknown }).code;
          this.warn(
            `persona draft failed: ${typeof code === "string" ? code : (error as Error).name}`,
          );
          throw draftFailed();
        });
        called = true;
        usage = addUsage(usage, result.usage);
        // An answer cut off by the token budget is never kept, even when its
        // JSON happens to close: the retry asks for shorter fields.
        const parsed =
          result.finishReason === "max-tokens"
            ? ({ ok: false, issue: DRAFT_TOO_LONG } as const)
            : parseDraft(answerText(result.message), run);
        if (parsed.ok) {
          draft = parsed.draft;
        } else {
          messages.push(
            result.message,
            textMessage("user", draftRepairMessage(locale, parsed.issue)),
          );
        }
      }
    } finally {
      if (called) await this.spend.record(model, usage);
    }
    if (draft === null) {
      this.warn("persona draft failed: invalid answer");
      throw draftFailed();
    }
    return draft;
  }
}
