import { addUsage, emptyUsage, generate, type Usage } from "@softistx/ai-core";
import type { Viewer } from "../../../auth/viewer";
import type { DraftLimit } from "../../../limits/ports";
import type { ModelAdapters } from "../../conversations";
import { textMessage } from "../../conversations/conversations.utils";
import type { MessageUsage } from "../../conversations/models";
import type { ModelDocument } from "../../models";
import type {
  DraftBudget,
  DraftModels,
  DraftSettings,
  DraftSpend,
} from "../../personas";
import {
  CREATIVITY_PLANS,
  type DraftCreativity,
  draftFailed,
  generatorFor,
  limitedDraft,
} from "../../personas";
import type { PersonaDocument } from "../../personas/models";
import type { GenerationChecks } from "../generations.integrity";
import { studioSystemPrompt, studioUserMessage } from "../generations.prompt";
import { GENERATION_MAX_TOKENS, parseAnswer } from "../generations.rules";
import type { GenerationKind } from "../models";

export type Write = {
  kind: GenerationKind;
  mature: boolean;
  creativity: DraftCreativity;
  // The model the member picked; null for the administrators' generator.
  modelId: string | null;
  request: string;
  persona: PersonaDocument | null;
  // The model comes from an earlier write: a fallback when it is gone.
  reuse?: boolean | undefined;
  // A refinement: the text to rewrite and what to change in it.
  base?: string | undefined;
  instruction?: string | undefined;
};

export type Written = {
  modelId: string;
  text: string;
  translation: string | null;
  usage: MessageUsage;
};

// The model call of the generation studio: the limit and the gates of a
// persona draft, one text written, its usage counted as one message. Nothing is
// stored here.
export class GenerationWriter {
  constructor(
    private readonly models: DraftModels,
    private readonly settings: DraftSettings,
    private readonly budget: DraftBudget,
    private readonly spend: DraftSpend,
    private readonly drafts: (viewerId: string) => DraftLimit,
    private readonly adapters: ModelAdapters,
    private readonly checks: GenerationChecks,
    private readonly play: boolean,
    private readonly viewer: Viewer | null,
    private readonly warn: (message: string) => void,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("generations: an operation needs a viewer");
    return this.viewer;
  }

  async write(input: Write): Promise<Written> {
    await limitedDraft(this.drafts(this.actor.id));
    if (input.mature) await this.checks.requireOpenable({ mature: true });
    this.checks.requireNoMinorContent([
      input.request,
      input.instruction,
      input.base,
    ]);
    const model = await this.modelFor(input);
    await this.budget.requireWithin(model.provider);
    const { usage, parsed } = await this.attempts(model, input);
    if (parsed === null) {
      this.warn("generation failed: empty answer");
      throw draftFailed();
    }
    this.checks.requireNoMinorContent([parsed.text, parsed.translation]);
    return {
      modelId: String(model._id),
      ...parsed,
      usage: { ...usage, webSearches: usage.webSearches ?? 0 },
    };
  }

  // The model the member picked, or the administrators' generator. A model
  // that was only kept from an earlier write (`reuse`) falls back when it is
  // no longer available.
  private async modelFor(input: Write): Promise<ModelDocument> {
    const deps = { models: this.models, settings: this.settings };
    if (input.reuse && input.modelId !== null) {
      try {
        return await generatorFor(
          deps,
          input.mature,
          this.warn,
          input.modelId,
          this.play,
        );
      } catch {
        this.warn("generation: the earlier model is not available");
        return generatorFor(deps, input.mature, this.warn, null, this.play);
      }
    }
    return generatorFor(
      deps,
      input.mature,
      this.warn,
      input.modelId,
      this.play,
    );
  }

  // Asks the model, twice at most, until its answer reads; the spend is
  // recorded for the calls made.
  private async attempts(model: ModelDocument, input: Write) {
    const adapter = this.adapters.adapterFor(model);
    const locale = this.actor.locale;
    const messages = [
      textMessage(
        "user",
        studioUserMessage({
          request: input.request,
          base: input.base,
          instruction: input.instruction,
        }),
      ),
    ];
    let usage: Usage = emptyUsage();
    let called = false;
    let parsed: ReturnType<typeof parseAnswer> = null;
    try {
      for (let attempt = 1; parsed === null && attempt <= 2; attempt += 1) {
        const result = await generate(adapter, {
          system: [
            {
              text: studioSystemPrompt({
                locale,
                kind: input.kind,
                mature: input.mature,
                creativity: input.creativity,
                persona: input.persona,
              }),
            },
          ],
          messages,
          temperature: CREATIVITY_PLANS[input.creativity].temperature,
          maxTokens: GENERATION_MAX_TOKENS,
        }).catch((error: unknown) => {
          const code = (error as { code?: unknown }).code;
          this.warn(
            `generation failed: ${typeof code === "string" ? code : (error as Error).name}`,
          );
          throw draftFailed();
        });
        called = true;
        usage = addUsage(usage, result.usage);
        parsed = parseAnswer(
          result.message.parts
            .map((part) => (part.type === "text" ? part.text : ""))
            .join(""),
          input.kind,
        );
      }
    } finally {
      if (called) await this.spend.record(model, usage);
    }
    return { usage, parsed };
  }
}
