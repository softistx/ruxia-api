import { z } from "zod";
import type { PersonaType, ReplyLength } from "./models";
import { replyLengths } from "./models";
import { TAGLINE_MAX } from "./personas.prompt";

// The pure rules of the AI-assisted persona drafts (issue "AI-assisted persona
// generation"): the creativity plans, the caps a draft respects, and the
// reading of the model's JSON answer. Nothing here calls a model or reads the
// database.

// The caps of the persona's own fields (`personas.model.ts`, and the
// listing's tagline).
export const DRAFT_CAPS = {
  name: 80,
  tagline: TAGLINE_MAX,
  description: 30_000,
  scenario: 2000,
  greeting: 500,
} as const;

// How much of the description the model is asked to write: far under the
// field's cap, so a draft reads in one screen or two.
export const DRAFT_DESCRIPTION_ASK = 3000;

// The lengths the model is asked for: a margin under each cap, since a model
// counts characters loosely and a text over its cap would be cut.
export const DRAFT_ASKS = {
  name: 60,
  tagline: 100,
  scenario: 1500,
  greeting: 400,
} as const;

// The description length asked of an improvement or a refinement: never less
// than the current text (an improvement does not shrink a long description),
// and a margin under the cap.
export function descriptionAsk(current: number): number {
  return Math.min(
    Math.max(DRAFT_DESCRIPTION_ASK, current),
    Math.floor(DRAFT_CAPS.description * 0.9),
  );
}

// How closely a draft follows the member's words, and the sampling it maps to.
export const DRAFT_CREATIVITIES = ["faithful", "balanced", "creative"] as const;
export type DraftCreativity = (typeof DRAFT_CREATIVITIES)[number];

export const CREATIVITY_PLANS: Record<
  DraftCreativity,
  { temperature: number; guidance: { en: string; fr: string } }
> = {
  faithful: {
    temperature: 0.3,
    guidance: {
      en: "Stay very close to the member's words: invent only what is needed to fill the fields.",
      fr: "Reste très proche des mots du membre : n'invente que ce qu'il faut pour remplir les champs.",
    },
  },
  balanced: {
    temperature: 0.7,
    guidance: {
      en: "Keep everything the member wrote, and invent the rest with measure.",
      fr: "Garde tout ce que le membre a écrit et invente le reste avec mesure.",
    },
  },
  creative: {
    temperature: 1,
    guidance: {
      en: "Keep everything the member wrote, and invent freely around it, with bold choices.",
      fr: "Garde tout ce que le membre a écrit et invente librement autour, avec des choix audacieux.",
    },
  },
};

// The most tokens a draft may take: its fields, not a novel. The short fields
// and the JSON take the base; the description adds about one token per three
// characters, so a long description is never cut off mid-answer.
export const DRAFT_MAX_TOKENS = 4000;

export function draftMaxTokens(askedDescription: number): number {
  return DRAFT_MAX_TOKENS + Math.ceil(askedDescription / 2.5);
}

// The issue fed back when the model ran out of tokens: the answer was cut off.
export const DRAFT_TOO_LONG =
  "the answer was cut off because it was too long: write shorter fields, within their limits";

// The fields of a draft as the member holds them (what a refine sends back, and
// what an improvement reads of a persona).
export type DraftFields = {
  name: string;
  tagline: string;
  age: number | null;
  description: string;
  scenario: string;
  greeting: string;
};

// A draft's fields as a request may send them: any of them missing or null.
export type LooseDraft = {
  [K in keyof DraftFields]?: DraftFields[K] | null | undefined;
};

// A draft as the model wrote it, fitted to the caps: stored values, nothing
// saved.
export type Draft = DraftFields & {
  suggestedType: PersonaType;
  suggestedReplyLength: ReplyLength;
  suggestedRoleplay: boolean;
};

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim())
    .transform((value) => cut(value, max));

// The answer's shape. Lenient where the member can change it (the suggestions
// fall back to the asked type), strict on what makes a persona (a name).
const answer = (type: PersonaType) =>
  z.object({
    name: z
      .string()
      .transform((value) => cut(value.replace(/\s+/g, " ").trim(), 80))
      .pipe(z.string().min(1)),
    tagline: z
      .string()
      .nullish()
      .transform((value) => cut(oneLine(value ?? ""), DRAFT_CAPS.tagline)),
    age: z
      .number()
      .nullish()
      .transform((value) =>
        typeof value === "number" && Number.isFinite(value)
          ? Math.min(150, Math.max(0, Math.round(value)))
          : null,
      ),
    description: text(DRAFT_CAPS.description).pipe(z.string().min(1)),
    scenario: text(DRAFT_CAPS.scenario),
    greeting: text(DRAFT_CAPS.greeting),
    suggestedType: z
      .string()
      .transform((value) => value.toLowerCase())
      .pipe(z.enum(["assistant", "companion"]))
      .catch(type),
    suggestedReplyLength: z
      .string()
      .transform((value) => value.toLowerCase())
      .pipe(z.enum(replyLengths))
      .catch("normal"),
    suggestedRoleplay: z.boolean().catch(type === "companion"),
  });

// A roleplay greeting's speech without quotation marks: the chat convention
// writes speech as plain text, and a model imitates its first message, so a
// quoted line there turns every reply into quotes. Actions (*...*) and
// thoughts keep theirs.
export function unquoteSpeech(value: string): string {
  return value
    .split(/(\*[^*\n]+\*)/)
    .map((segment) =>
      segment.startsWith("*")
        ? segment
        : segment.replace(/[«“"]\s*([^«»“”"*\n]+?)\s*[»”"]/g, "$1"),
    )
    .join("");
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

// A text over its cap, cut to `max` characters: at the end of its last whole
// sentence (or paragraph) when one ends in the second half, else at the last
// space (or hard when it has none near the end), with no trailing blank.
export function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  let end = -1;
  for (const match of head.matchAll(/[.!?…»"*)](?=\s)|\n/g)) {
    end = match.index + (match[0] === "\n" ? 0 : 1);
  }
  if (end > max * 0.5) return head.slice(0, end).trimEnd();
  const space = head.lastIndexOf(" ");
  return (space > max * 0.8 ? head.slice(0, space) : head).trimEnd();
}

// The JSON object inside a model's answer: the text itself, a fenced block, or
// the span from the first `{` to the last `}`. Undefined when there is none.
export function jsonOf(answerText: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(answerText)?.[1];
  const candidates = [answerText.trim(), fenced?.trim()];
  const open = answerText.indexOf("{");
  const close = answerText.lastIndexOf("}");
  if (open !== -1 && close > open) {
    candidates.push(answerText.slice(open, close + 1));
  }
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === "") continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // The next reading.
    }
  }
  return undefined;
}

export type ParsedDraft =
  | { ok: true; draft: Draft }
  | { ok: false; issue: string };

// Reads a model's answer as a draft: JSON, then the schema, then the mature
// floor (an adult persona is at least 18: a younger or missing age becomes 18).
// A refusal carries a short issue the retry feeds back (never the answer).
export function parseDraft(
  answerText: string,
  asked: { type: PersonaType; mature: boolean },
): ParsedDraft {
  const json = jsonOf(answerText);
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { ok: false, issue: "the answer is not one JSON object" };
  }
  const parsed = answer(asked.type).safeParse(json);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join("."));
    return {
      ok: false,
      issue: `missing or invalid: ${[...new Set(paths)].join(", ")}`,
    };
  }
  const draft = parsed.data;
  const roleplay =
    draft.suggestedType === "companion" || draft.suggestedRoleplay;
  return {
    ok: true,
    draft: {
      ...draft,
      greeting: roleplay ? unquoteSpeech(draft.greeting) : draft.greeting,
      age: asked.mature ? Math.max(draft.age ?? 18, 18) : draft.age,
    },
  };
}

// The text of a model's answer: its text parts, joined.
export function answerText(message: {
  parts: readonly { type: string; text?: string }[];
}): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("");
}

// The texts of a draft the legal floor reads (a minor never meets sexual
// content): every field that holds prose.
export function draftTexts(fields: LooseDraft): string[] {
  return [
    fields.name,
    fields.tagline,
    fields.description,
    fields.scenario,
    fields.greeting,
  ].filter((text): text is string => typeof text === "string");
}

// A previous draft as complete fields: what is missing reads as empty.
export function draftFields(previous: LooseDraft): DraftFields {
  return {
    name: previous.name ?? "",
    tagline: previous.tagline ?? "",
    age: previous.age ?? null,
    description: previous.description ?? "",
    scenario: previous.scenario ?? "",
    greeting: previous.greeting ?? "",
  };
}
