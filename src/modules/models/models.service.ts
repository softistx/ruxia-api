import { ConflictError, NotFoundError } from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import { invalid } from "../../shared/errors";
import {
  disabled,
  notFound,
  offline,
  promptNoteTooLong,
  samplerOutOfRange,
  samplersOllamaOnly,
  unfilteredClaude,
} from "./models.errors";
import type { ModelDocument } from "./models.model";
import {
  firstOutOfBounds,
  patchedSamplers,
  SAMPLER_BOUNDS,
  type SamplerField,
} from "./models.samplers.rules";
import type { StatusStore } from "./models.status";
import { isUnfiltered, PROMPT_NOTE_LIMIT } from "./models.unfiltered.rules";
import { type ModelUsage, matchesUsage, usageOf } from "./models.usage.rules";
import {
  failureCode,
  inCatalogueOrder,
  isAvailable,
  viewOf,
} from "./models.utils";

const LABEL_LIMIT = 60;
type SamplerInput = Partial<Record<SamplerField, number | null | undefined>> & {
  promptNote?: string | null | undefined;
};
type Patch =
  | { enabled: boolean }
  | { unfiltered: boolean }
  | { usage: ModelUsage }
  | { label: string }
  | {
      samplers: NonNullable<ModelDocument["samplers"]>;
      promptNote?: string;
    };

// The model catalogue, for one request: the resolver ran the guard first
// (member to list, admin to list the disabled and to enable). Availability is
// read from the status the probe cached, never probed here.
export class ModelsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly statuses: StatusStore,
    // Already throttled (src/modules/services.ts): called on every failure.
    private readonly warn: (message: string) => void,
  ) {}

  // The last probe's answer; a store that fails reads as "no answer", so the
  // Ollama models are unavailable rather than the query failing.
  private async status() {
    try {
      return await this.statuses.get();
    } catch (error) {
      this.warn(`models status unavailable: ${failureCode(error)}`);
      return undefined;
    }
  }

  async list(options: { includeDisabled: boolean; usage?: ModelUsage | null }) {
    const [found, status] = await Promise.all([
      this.mongo.db.models.findMany(
        options.includeDisabled ? {} : { filter: { enabled: true } },
      ),
      this.status(),
    ]);
    return found
      .filter((model) => matchesUsage(model, options.usage))
      .sort(inCatalogueOrder)
      .map((model) => viewOf(model, status, options.includeDisabled));
  }

  // Enables or disables a model; one already in that state is left as it is.
  // A write that lost a race is read again and retried once.
  setEnabled(id: string, enabled: boolean) {
    return this.change(id, { enabled });
  }

  // Marks a model unfiltered or not, the same way.
  setUnfiltered(id: string, unfiltered: boolean) {
    return this.change(id, (model) => {
      if (unfiltered && model.provider === "anthropic") {
        throw unfilteredClaude(model);
      }
      return { unfiltered };
    });
  }

  // Sets who the model is for (companions, assistants or both).
  setUsage(id: string, usage: ModelUsage) {
    return this.change(id, { usage });
  }

  // Renames a model: the label is trimmed and must keep 1 to 60 characters.
  async setLabel(id: string, label: string) {
    const text = label.trim();
    if (text === "" || text.length > LABEL_LIMIT) {
      throw invalid([
        {
          path: "label",
          code:
            text === ""
              ? "validation.errors.required"
              : "validation.errors.invalid",
        },
      ]);
    }
    return await this.change(id, { label: text });
  }

  // Changes an Ollama model's generation settings: a number sets a field,
  // `null` resets it to the default, an omitted field stays. Out of bounds is
  // `sampler-out-of-range`; a Claude model has none (`samplers-ollama-only`).
  async updateSamplers(id: string, input: SamplerInput) {
    const { promptNote, ...samplers } = input;
    const bad = firstOutOfBounds(samplers);
    if (bad !== undefined) throw samplerOutOfRange(bad, SAMPLER_BOUNDS[bad]);
    const note = promptNote?.trim();
    if (note !== undefined && note.length > PROMPT_NOTE_LIMIT) {
      throw promptNoteTooLong(PROMPT_NOTE_LIMIT);
    }
    return await this.change(id, (model) => {
      if (model.provider !== "ollama") throw samplersOllamaOnly(model);
      return {
        samplers: patchedSamplers(model.samplers, samplers),
        // Omitted: kept; null or blank: cleared (stored as "": a shallow
        // patch cannot remove a field).
        ...(promptNote !== undefined && { promptNote: note ?? "" }),
      };
    });
  }

  private async change(
    id: string,
    patch: Patch | ((m: ModelDocument) => Patch),
  ) {
    try {
      return await this.apply(id, patch);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      return this.apply(id, patch);
    }
  }

  private async apply(
    id: string,
    patchOf: Patch | ((m: ModelDocument) => Patch),
  ) {
    const models = this.mongo.db.models;
    const model = await models.findById(id);
    if (!model) throw notFound();
    const patch = typeof patchOf === "function" ? patchOf(model) : patchOf;
    try {
      const saved = Object.entries(patch).every(
        ([field, value]) =>
          JSON.stringify(model[field as keyof typeof patch]) ===
          JSON.stringify(value),
      )
        ? model
        : await models.update(id, patch);
      return viewOf(saved, await this.status());
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // Whether the catalogue holds the model and an administrator enabled it:
  // what a persona's default model must be. Availability is not asked, so an
  // Ollama model that is offline still counts (`requireAvailable` is the
  // send's check).
  async enabled(id: string): Promise<boolean> {
    const model = await this.mongo.db.models.findById(id);
    return model?.enabled === true;
  }

  // Whether an administrator marked the model unfiltered (false for an id the
  // catalogue lacks): what a mature persona needs.
  async unfiltered(id: string): Promise<boolean> {
    const model = await this.mongo.db.models.findById(id);
    return isUnfiltered(model);
  }

  // Who the model is for (`both` for an id the catalogue lacks: the missing
  // model is refused by `enabled`, not here): what a persona's type checks.
  async usage(id: string): Promise<ModelUsage> {
    return usageOf(await this.mongo.db.models.findById(id));
  }

  // The first enabled, unfiltered model that runs on the team's own server
  // (Ollama) and can answer now, in catalogue order: the generator of a mature
  // persona draft when no administrator chose one. Null when there is none.
  async firstUnfiltered(): Promise<ModelDocument | null> {
    const [found, status] = await Promise.all([
      this.mongo.db.models.findMany({
        filter: { enabled: true, unfiltered: true, provider: "ollama" },
      }),
      this.status(),
    ]);
    return (
      found.sort(inCatalogueOrder).find((m) => isAvailable(m, status)) ?? null
    );
  }

  // The enabled models that are not unfiltered: local ones first, then the
  // others, each in catalogue order.
  private async filtered(): Promise<ModelDocument[]> {
    const found = await this.mongo.db.models.findMany({
      filter: { enabled: true },
    });
    const kept = found
      .filter((model) => !isUnfiltered(model))
      .sort(inCatalogueOrder);
    return [
      ...kept.filter((model) => model.provider === "ollama"),
      ...kept.filter((model) => model.provider !== "ollama"),
    ];
  }

  // The first of them: what a group's persona falls back to outside an 18+
  // group. Availability is not asked. Null when there is none.
  async firstFiltered(): Promise<ModelDocument | null> {
    return (await this.filtered())[0] ?? null;
  }

  // The first of them that can answer now (an Ollama model the server does not
  // have is skipped): the generator of a draft that is not mature when no
  // administrator chose one. Never an unfiltered model. Null when there is none.
  async firstAvailable(): Promise<ModelDocument | null> {
    const [found, status] = await Promise.all([this.filtered(), this.status()]);
    return found.find((model) => isAvailable(model, status)) ?? null;
  }

  // The enabled models the AI helpers of the messaging may use: the ones on
  // the team's own server (Ollama), then Claude Haiku, each in catalogue order.
  // The caller leaves Claude out for an 18+ space.
  async assistCandidates(): Promise<{
    local: ModelDocument[];
    claude: ModelDocument[];
  }> {
    const found = (
      await this.mongo.db.models.findMany({ filter: { enabled: true } })
    ).sort(inCatalogueOrder);
    return {
      local: found.filter((model) => model.provider === "ollama"),
      claude: found.filter(
        (model) =>
          model.provider === "anthropic" && /haiku/i.test(String(model._id)),
      ),
    };
  }

  // The model, or `not-found` for an id the catalogue lacks and `disabled` for
  // one an administrator has not enabled: what the team's default model must
  // be. Availability is not asked.
  async requireEnabled(id: string): Promise<ModelDocument> {
    const model = await this.mongo.db.models.findById(id);
    if (!model) throw notFound();
    if (!model.enabled) throw disabled(model);
    return model;
  }

  // The provider of a model of the catalogue, undefined for an id that names
  // none: what a send reads to tell a paid model from a free one, before
  // `requireAvailable` refuses the unknown, disabled or offline ones.
  async providerOf(id: string) {
    return (await this.mongo.db.models.findById(id))?.provider;
  }

  // What a send to `id` calls before it reaches the provider: the model, or
  // `not-found`, `disabled` (an admin has not enabled it) and `offline` (an
  // Ollama server that is off or does not have it).
  async requireAvailable(id: string): Promise<ModelDocument> {
    const model = await this.mongo.db.models.findById(id);
    if (!model) throw notFound();
    if (!model.enabled) throw disabled(model);
    if (!isAvailable(model, await this.status())) throw offline(model);
    return model;
  }
}
