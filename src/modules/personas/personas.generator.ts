import type { ModelDocument } from "../models";
import { draftUnavailable, matureModelFiltered } from "./personas.errors";
import type { DraftModels, DraftSettings } from "./personas.integrity";

// Which model writes for the member: what the persona drafts and the
// generation studio share. The administrators' generator, else the first
// unfiltered local model; a mature text needs an unfiltered one.
export async function generatorFor(
  deps: { models: DraftModels; settings: DraftSettings },
  mature: boolean,
  warn: (message: string) => void,
  // The model the member picked, tried before the administrators' choice.
  picked?: string | null,
): Promise<ModelDocument> {
  let model: ModelDocument | null = null;
  if (typeof picked === "string") {
    // A model the member named is theirs to get or to be refused: no fallback.
    model = await deps.models.requireAvailable(picked);
    if (mature && model.unfiltered !== true) throw matureModelFiltered();
    return model;
  }
  const chosen = await deps.settings.personaGeneratorModelId();
  if (chosen !== null) {
    try {
      model = await deps.models.requireAvailable(chosen);
    } catch {
      warn("draft generator: the chosen generator is not available");
    }
  }
  model ??= await deps.models.firstUnfiltered();
  if (model === null) throw draftUnavailable();
  if (mature && model.unfiltered !== true) {
    const unfiltered = await deps.models.firstUnfiltered();
    if (unfiltered === null) throw matureModelFiltered();
    return unfiltered;
  }
  return model;
}
