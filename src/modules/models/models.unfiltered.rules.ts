import type { ModelDocument } from "./models.model";

// Whether a model answers adult content. A Claude model never does, whatever
// is stored: Anthropic's usage policy forbids explicit sexual content, so the
// flag is ignored for the provider and the heat and adult decisions read
// this, never `model.unfiltered` itself.
export const isUnfiltered = (
  model: Pick<ModelDocument, "provider" | "unfiltered"> | null | undefined,
): boolean => model?.provider !== "anthropic" && model?.unfiltered === true;

// The longest per-model prompt note.
export const PROMPT_NOTE_LIMIT = 1000;
