import type { FieldIssue } from "../../shared/errors";
import { DRAFT_CAPS } from "../personas/personas.draft.rules";
import type { GenerationKind } from "./models";

// The pure rules of the generation studio: what a request must be, how an
// image prompt is told, and how the model's answer is read. Nothing here calls
// a model or reads the database.

export const TITLE_MAX = 120;

// The most tokens one text may take, and the longest text kept.
export const GENERATION_MAX_TOKENS = 4000;
export const TEXT_KEPT = 40_000;

// The persona fields a text can be applied to, with the cap of each.
export const APPLY_FIELDS = [
  "description",
  "greeting",
  "scenario",
  "tagline",
] as const;
export type ApplyField = (typeof APPLY_FIELDS)[number];
export const APPLY_CAPS: Record<ApplyField, number> = {
  description: DRAFT_CAPS.description,
  greeting: DRAFT_CAPS.greeting,
  scenario: DRAFT_CAPS.scenario,
  tagline: DRAFT_CAPS.tagline,
};

// The line that separates an image prompt from its translation in the model's
// answer.
export const TRANSLATION_MARK = "---TRANSLATION---";

// A request that asks for a prompt for an image generator: told by its words,
// when no template said so.
const IMAGE_PROMPT =
  /\b(image|photo|picture|portrait|midjourney|stable diffusion|flux|dall-?e|text-to-image)\s+prompt\b|\bprompts?\s+(?:d['’]\s?|de\s+|pour\s+(?:une?\s+)?)?(?:image|photo|portrait|midjourney|stable diffusion)/i;

export function detectKind(request: string): GenerationKind {
  return IMAGE_PROMPT.test(request) ? "image-prompt" : "text";
}

// The title of a new generation: the request's first line, cut at a word.
export function titleOf(request: string): string {
  const line = request.trim().split(/\r?\n/, 1)[0] ?? "";
  if (line.length <= 80) return line;
  const head = line.slice(0, 80);
  const space = head.lastIndexOf(" ");
  return `${(space > 50 ? head.slice(0, space) : head).trimEnd()}…`;
}

// What an input must be: a request, and (for a refinement) an instruction.
export function requestIssues(input: {
  request?: string | undefined;
  instruction?: string | undefined;
}): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.request !== undefined && input.request.trim() === "") {
    issues.push({ path: "request", code: "validation.errors.required" });
  }
  if (input.instruction !== undefined && input.instruction.trim() === "") {
    issues.push({ path: "instruction", code: "validation.errors.required" });
  }
  return issues;
}

// The answer of the model read as a version: an image prompt is the English
// prompt, then the mark, then the translation; a text is the whole answer.
// Nothing usable (empty) is null.
export function parseAnswer(
  answer: string,
  kind: GenerationKind,
): { text: string; translation: string | null } | null {
  const trimmed = answer.trim();
  if (trimmed === "") return null;
  if (kind === "text")
    return { text: trimmed.slice(0, TEXT_KEPT), translation: null };
  const at = trimmed.toUpperCase().indexOf(TRANSLATION_MARK);
  if (at === -1)
    return { text: trimmed.slice(0, TEXT_KEPT), translation: null };
  const text = trimmed.slice(0, at).trim();
  const translation = trimmed.slice(at + TRANSLATION_MARK.length).trim();
  if (text === "") return null;
  return {
    text: text.slice(0, TEXT_KEPT),
    translation: translation === "" ? null : translation.slice(0, TEXT_KEPT),
  };
}

// Whether a version's text fits the persona field it is applied to.
export function fitsField(text: string, field: ApplyField): boolean {
  return text.length <= APPLY_CAPS[field];
}
