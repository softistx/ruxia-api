import { escapeRegex } from "../../shared/text";
import type { MessageUsage } from "../conversations/models";
import type { DraftCreativity } from "../personas/personas.draft.rules";
import type { ApplyField } from "./generations.rules";
import type { GenerationKind, GenerationTemplateDocument } from "./models";

// Small helpers of the generation studio: the schema's enums and the stored
// ones, the listing's search, a template read in the member's language.
// Nothing here reads a collection.

type Locale = "en" | "fr";

export const shownKind = (kind: GenerationKind) =>
  kind === "image-prompt" ? ("IMAGE_PROMPT" as const) : ("TEXT" as const);

export const storedKind = (
  kind: string | null | undefined,
): GenerationKind | undefined =>
  kind === "IMAGE_PROMPT"
    ? "image-prompt"
    : kind === "TEXT"
      ? "text"
      : undefined;

export const creativityOf = (
  creativity: string | null | undefined,
): DraftCreativity =>
  creativity === "FAITHFUL"
    ? "faithful"
    : creativity === "CREATIVE"
      ? "creative"
      : "balanced";

export const shownCreativity = (creativity: DraftCreativity) =>
  creativity === "faithful"
    ? ("FAITHFUL" as const)
    : creativity === "creative"
      ? ("CREATIVE" as const)
      : ("BALANCED" as const);

export const applyFieldOf = (field: string): ApplyField =>
  field.toLowerCase() as ApplyField;

// The listing's filter: the member's own live generations whose title or
// request contains the text, ignoring case.
export function listFilter(ownerId: string, search: string | null | undefined) {
  const text = search?.trim() ?? "";
  const pattern = { $regex: escapeRegex(text), $options: "i" };
  return {
    ownerId,
    ...(text !== "" && { $or: [{ title: pattern }, { request: pattern }] }),
  };
}

// A template as the member reads it: its label and starting text in their
// language, and whether it is one of their own.
export function templateView(
  template: GenerationTemplateDocument,
  locale: Locale,
) {
  return {
    id: String(template._id),
    kind: shownKind(template.kind),
    label: template.labels[locale],
    prompt: template.prompts[locale],
    provided: template.ownerId === null,
    createdAt: template.createdAt,
  };
}

export const noUsage = (): MessageUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
});
