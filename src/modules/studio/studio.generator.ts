import { generateObject, type ModelAdapter } from "@softistx/ai-core";
import type { Viewer } from "../../auth/viewer";
import type { DraftLimit } from "../../limits/ports";
import { anySexualMinorContent } from "../../shared/minors";
import type { ModelAdapters } from "../conversations";
import { textMessage } from "../conversations/conversations.utils";
import type { ModelDocument } from "../models";
import {
  type DraftBudget,
  type DraftModels,
  type DraftSettings,
  type DraftSpend,
  draftUnavailable,
  generatorFor,
} from "../personas";
import {
  generationFailed,
  limitedGeneration,
  minorContent,
  unavailable,
} from "./studio.errors";
import type { StudioKind } from "./studio.model";
import { studioSystemPrompt, studioUserMessage } from "./studio.prompt";
import { answerSchema } from "./studio.rules";

const MAX_TOKENS = 4000;

export type GenerateRequest = {
  kind: StudioKind;
  brief: string;
  // The draft's current fields, for a redo or a one-field rewrite.
  base?: Record<string, string> | undefined;
  instruction?: string | undefined;
  field?: string | undefined;
};

// The model call of the studio: one `generateObject` per draft, with the
// schema of the kind. It counts one generation against the member's limit and
// one message of their spend, stops at their budget, and refuses a brief or an
// answer that pairs sexual content with a minor. A failure is logged without
// any content.
export class StudioGenerator {
  constructor(
    private readonly models: DraftModels,
    private readonly settings: DraftSettings,
    private readonly budget: DraftBudget,
    private readonly spend: DraftSpend,
    private readonly drafts: (viewerId: string) => DraftLimit,
    private readonly adapters: ModelAdapters,
    private readonly viewer: Viewer | null,
    private readonly warn: (message: string) => void,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("studio: an operation needs a viewer");
    return this.viewer;
  }

  // The fields of a draft, every one of them (a one-field rewrite is merged
  // by the caller).
  async generate(request: GenerateRequest): Promise<Record<string, string>> {
    await limitedGeneration(this.drafts(this.actor.id));
    const texts = [
      request.brief,
      request.instruction,
      ...Object.values(request.base ?? {}),
    ];
    if (anySexualMinorContent(texts)) throw minorContent();
    const model = await this.model();
    await this.budget.requireWithin(model.provider);
    const fields = await this.ask(model, request);
    if (anySexualMinorContent(Object.values(fields))) throw minorContent();
    return fields;
  }

  private async model(): Promise<ModelDocument> {
    try {
      return await generatorFor(
        { models: this.models, settings: this.settings },
        false,
        this.warn,
      );
    } catch (error) {
      if (
        (error as { extensions?: { code?: unknown } }).extensions?.code ===
        draftUnavailable().extensions["code"]
      ) {
        throw unavailable();
      }
      throw error;
    }
  }

  private async ask(
    model: ModelDocument,
    request: GenerateRequest,
  ): Promise<Record<string, string>> {
    const locale = this.actor.locale;
    const adapter: ModelAdapter = this.adapters.adapterFor(model);
    try {
      const { object, usage } = await generateObject(
        adapter,
        {
          system: [{ text: studioSystemPrompt(request.kind, locale) }],
          messages: [
            textMessage("user", studioUserMessage({ locale, ...request })),
          ],
          maxTokens: MAX_TOKENS,
        },
        answerSchema(request.kind),
        { repair: true },
      );
      await this.spend.record(model, usage);
      return object;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      this.warn(
        `studio draft failed: ${typeof code === "string" ? code : (error as Error).name}`,
      );
      const spent = (error as { usage?: Parameters<DraftSpend["record"]>[1] })
        .usage;
      if (spent) await this.spend.record(model, spent);
      throw generationFailed();
    }
  }
}
