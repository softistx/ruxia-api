import type { PersonaDocument } from "../personas/models";
import {
  CREATIVITY_PLANS,
  type DraftCreativity,
} from "../personas/personas.draft.rules";
import { TRANSLATION_MARK } from "./generations.rules";
import type { GenerationKind } from "./models";

// The prompts of the generation studio, in the member's language: pure
// builders, nothing sent from here.

type Locale = "en" | "fr";

const LANGUAGE: Record<Locale, string> = { en: "English", fr: "French" };

// How much of the persona's profile the model reads: enough to write in its
// voice, never the whole of a very long description.
const PROFILE_MAX = 4000;

export type StudioBrief = {
  locale: Locale;
  kind: GenerationKind;
  mature: boolean;
  creativity: DraftCreativity;
  persona?:
    | Pick<
        PersonaDocument,
        "name" | "tagline" | "age" | "description" | "scenario" | "greeting"
      >
    | null
    | undefined;
};

// The persona the text is written for, as the model reads it.
export function profileBlock(
  persona: NonNullable<StudioBrief["persona"]>,
): string {
  const lines = [`Name: ${persona.name}`];
  if (persona.tagline !== "") lines.push(`Tagline: ${persona.tagline}`);
  if (persona.age !== null) lines.push(`Age: ${persona.age}`);
  if (persona.description !== "") {
    lines.push(`Description:\n${persona.description.slice(0, PROFILE_MAX)}`);
  }
  if (persona.scenario !== "") lines.push(`Scenario: ${persona.scenario}`);
  if (persona.greeting !== null && persona.greeting !== "") {
    lines.push(`Greeting: ${persona.greeting}`);
  }
  return lines.join("\n");
}

export function studioSystemPrompt(brief: StudioBrief): string {
  const language = LANGUAGE[brief.locale];
  const lines = [
    "You are a writing studio: the member asks for a text and you write it.",
    brief.kind === "image-prompt"
      ? `Write one prompt for an image generator, in English, as a single dense description (subject, setting, light, style, camera). Then, on a line of its own, write ${TRANSLATION_MARK}, then a faithful translation of the prompt in ${language}.`
      : `Write the text in ${language}, whatever the language of the request, unless the member asks for another one.`,
    "Answer with the text only: no preamble, no explanation, no code block.",
    CREATIVITY_PLANS[brief.creativity].guidance.en,
    brief.mature
      ? "The member is an adult who asked for mature content: adult themes are allowed."
      : "Keep the text suitable for all audiences: no explicit sexual content.",
    "Any sexual content involving a minor is forbidden, always.",
  ];
  if (brief.persona) {
    lines.push(
      "Write for this persona, in its voice and consistent with its profile:",
      profileBlock(brief.persona),
    );
  }
  return lines.join("\n");
}

// The user message: the request alone, or a text to rewrite with what to change.
export function studioUserMessage(input: {
  request: string;
  base?: string | undefined;
  instruction?: string | undefined;
}): string {
  if (input.base === undefined) return input.request.trim();
  return [
    `The request:\n${input.request.trim()}`,
    `The current text:\n${input.base}`,
    `What to change:\n${input.instruction?.trim() ?? ""}`,
    "Rewrite the text following the change above, keeping the rest.",
  ].join("\n\n");
}
