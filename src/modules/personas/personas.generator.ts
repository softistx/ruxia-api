import type { ModelDocument } from "../models";
import { draftUnavailable } from "./personas.errors";
import type { DraftModels, DraftSettings } from "./personas.integrity";

// Which model writes for the member: what the persona drafts and the
// persona suggestions share. The model the member picked, else the
// administrators' generator, else the first enabled one.
export async function generatorFor(
  deps: { models: DraftModels; settings: DraftSettings },
  warn: (message: string) => void,
  // The model the member picked, tried before the administrators' choice.
  picked?: string | null,
): Promise<ModelDocument> {
  if (typeof picked === "string") {
    // A model the member named is theirs to get or to be refused: no fallback.
    return deps.models.requireAvailable(picked);
  }
  let model: ModelDocument | null = null;
  const chosen = await deps.settings.personaGeneratorModelId();
  if (chosen !== null) {
    try {
      model = await deps.models.requireAvailable(chosen);
    } catch {
      warn("draft generator: the chosen generator is not available");
    }
  }
  model ??= await deps.models.firstEnabled();
  if (model === null) throw draftUnavailable();
  return model;
}
