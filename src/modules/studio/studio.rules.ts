import { z } from "zod";
import type { FieldIssue } from "../../shared/errors";
import type { StudioKind } from "./studio.model";

// The texts each kind of draft holds, with their caps (those of the real
// item the draft becomes). The `required` ones must be non-blank to save.
export const STUDIO_FIELDS = {
  assistant: {
    name: { max: 80, required: true },
    tagline: { max: 120, required: false },
    description: { max: 30_000, required: true },
    scenario: { max: 2000, required: false },
    greeting: { max: 500, required: false },
  },
  skill: {
    name: { max: 80, required: true },
    description: { max: 500, required: true },
    instructions: { max: 8000, required: true },
  },
  template: {
    name: { max: 80, required: true },
    body: { max: 8000, required: true },
  },
} as const satisfies Record<
  StudioKind,
  Record<string, { max: number; required: boolean }>
>;

// The tagline of an assistant is one line (the persona's own rule).
const oneLine = (name: string) => name === "tagline";

export const BRIEF_MAX = 2000;
// How long an unsaved draft is kept after its last change.
export const DRAFT_TTL_DAYS = 30;

export const fieldNames = (kind: StudioKind): string[] =>
  Object.keys(STUDIO_FIELDS[kind]);

type Caps = Record<string, { max: number; required: boolean }>;
const capsOf = (kind: StudioKind): Caps => STUDIO_FIELDS[kind];

// What the model must answer for a kind: every field a string, fitted to its
// cap (a model that overshoots is cut, never refused), an optional one may be
// missing.
export function answerSchema(kind: StudioKind) {
  const shape: Record<string, z.ZodType<string>> = {};
  for (const [name, { max, required: must }] of Object.entries(capsOf(kind))) {
    const text = z
      .string()
      .nullish()
      .transform((value) => {
        const raw = (value ?? "").trim();
        return (oneLine(name) ? raw.replace(/\s*[\r\n]+\s*/g, " ") : raw).slice(
          0,
          max,
        );
      });
    shape[name] = must ? text.refine((value) => value !== "", "empty") : text;
  }
  return z.object(shape);
}

// The issues of a set of fields the member edits: a name the kind does not
// have, or a text over its cap, is `invalid`; a required one blanked (or null)
// is `required`. A name left undefined is not checked.
export function fieldIssues(
  kind: StudioKind,
  fields: Record<string, string | null | undefined>,
): FieldIssue[] {
  const caps = capsOf(kind);
  const issues: FieldIssue[] = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const cap = caps[name];
    const path = `fields.${name}`;
    if (cap === undefined) {
      issues.push({ path, code: "validation.errors.invalid" });
    } else if ((value ?? "").trim() === "") {
      if (cap.required) {
        issues.push({ path, code: "validation.errors.required" });
      }
    } else if (
      value !== null &&
      (value.length > cap.max || (oneLine(name) && /[\r\n]/.test(value.trim())))
    ) {
      issues.push({ path, code: "validation.errors.invalid" });
    }
  }
  return issues;
}

// The required fields a draft still lacks: what a save refuses.
export function missingFields(
  kind: StudioKind,
  fields: Record<string, string>,
): FieldIssue[] {
  return Object.entries(capsOf(kind))
    .filter(([name, cap]) => cap.required && (fields[name] ?? "").trim() === "")
    .map(([name]) => ({
      path: `fields.${name}`,
      code: "validation.errors.required",
    }));
}
