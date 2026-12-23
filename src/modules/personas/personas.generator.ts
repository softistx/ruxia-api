import { modelPlayMode } from "../conversations/conversations.errors";
import { isUnfiltered, type ModelDocument } from "../models";
import {
  draftUnavailable,
  matureModelFiltered,
  maturePlayMode,
} from "./personas.errors";
import type { DraftModels, DraftSettings } from "./personas.integrity";

// Which model writes for the member: what the persona drafts and the
// generation studio share. The administrators' generator, else the first
// unfiltered local model, else, for a text that is not mature, the first
// available filtered model; a mature text needs an unfiltered one.
export async function generatorFor(
  deps: { models: DraftModels; settings: DraftSettings },
  mature: boolean,
  warn: (message: string) => void,
  // The model the member picked, tried before the administrators' choice.
  picked?: string | null,
  // Mode Play: no unfiltered model, so no mature text and no unfiltered fallback.
  play = false,
): Promise<ModelDocument> {
  if (play && mature) throw maturePlayMode();
  let model: ModelDocument | null = null;
  if (typeof picked === "string") {
    // A model the member named is theirs to get or to be refused: no fallback.
    model = await deps.models.requireAvailable(picked);
    if (play && isUnfiltered(model)) throw modelPlayMode();
    if (mature && !isUnfiltered(model)) throw matureModelFiltered();
    return model;
  }
  const chosen = await deps.settings.personaGeneratorModelId();
  if (chosen !== null) {
    try {
      model = await deps.models.requireAvailable(chosen);
      if (play && isUnfiltered(model)) model = null;
    } catch {
      warn("draft generator: the chosen generator is not available");
    }
  }
  if (!play) model ??= await deps.models.firstUnfiltered();
  if (!mature) model ??= await deps.models.firstAvailable();
  if (model === null) throw draftUnavailable();
  if (mature && !isUnfiltered(model)) {
    const unfiltered = await deps.models.firstUnfiltered();
    if (unfiltered === null) throw matureModelFiltered();
    return unfiltered;
  }
  return model;
}
