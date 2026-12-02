import type { PersonaDocument } from "./models";

// The longest tagline a listing shows.
export const TAGLINE_MAX = 120;

// The one line a listing shows for a persona: its tagline, else the first
// sentence of its description (cut at the first `.`, `!` or `?` that ends a
// word, or at a newline), shortened to `TAGLINE_MAX` characters.
export function taglineOf(tagline: string, description: string) {
  const own = tagline.trim();
  const text = own === "" ? firstSentence(description) : own;
  return text.length <= TAGLINE_MAX
    ? text
    : `${text.slice(0, TAGLINE_MAX - 1).trimEnd()}…`;
}

function firstSentence(description: string) {
  const text = description.trim();
  const end = text.search(/[.!?](?=\s|$)|[\r\n]/);
  if (end === -1) return text;
  return text
    .slice(
      0,
      text[end] === "." || text[end] === "!" || text[end] === "?"
        ? end + 1
        : end,
    )
    .trim();
}

// The system prompt of a persona: its identity (name, age), its description,
// the greeting it opens with, then its scenario as a block of its own. It
// always opens with who the persona is.
export function promptOf(
  persona: Pick<
    PersonaDocument,
    "name" | "age" | "description" | "scenario" | "greeting"
  >,
) {
  const description = persona.description.trim();
  const scenario = persona.scenario.trim();
  const greeting = persona.greeting?.trim() ?? "";
  return [
    `You are ${persona.name}.`,
    persona.age !== null && `Age: ${persona.age}`,
    description,
    greeting !== "" &&
      `You open a conversation with this greeting: ${greeting}`,
    scenario !== "" && `Scenario:\n${scenario}`,
  ]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join("\n");
}
