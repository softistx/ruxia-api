import type { PersonaDocument, RelationshipStage } from "./models";
import { HEAT_BLOCKS, heatOf } from "./personas.heat.rules";
import {
  circumstancesBlock,
  effectiveHeat,
  STAGE_BLOCKS,
} from "./personas.relationship.rules";
import { isRoleplay, roleplayBlock } from "./personas.roleplay.rules";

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

// Who the macros stand for: `{{char}}` (alias `{{persona}}`) is the persona's
// name, `{{user}}` the member's nickname for it, else their display name.
export interface MacroNames {
  char: string;
  user: string;
}

const MACRO = /\{\{\s*(char|persona|user)\s*\}\}/gi;

// Replaces `{{char}}`, `{{persona}}` and `{{user}}` (any case, inner spaces
// allowed) in a text; any other `{{…}}` is left as written. Pure: the stored
// text keeps its macros, only what the model reads or the member is shown is
// expanded.
export function expandMacros(text: string, names: MacroNames) {
  return text.replace(MACRO, (_, name: string) =>
    name.toLowerCase() === "user" ? names.user : names.char,
  );
}

// The system prompt of a persona: its identity (name, age), its description,
// the greeting it opens with, then its scenario as a block of its own. It
// always opens with who the persona is. A companion, or an assistant with
// `roleplay`, ends with the roleplay convention (`roleplayBlock`, explicit narration only for a mature persona on an unfiltered model). Macros are expanded in the three
// texts with `user`, the member's name for the conversation. `scene` is the
// conversation's own scenario: when given (not null) it replaces the
// persona's for this conversation. A mature persona on an `unfiltered` model
// ends with its heat block (`HEAT_BLOCKS`), never otherwise. `relation` is
// what a roleplay run adds: the member's current time (the circumstances) and,
// for a companion whose relationship evolves, its `stage`: the stage block
// follows the roleplay convention, and the heat block only when the stage lets
// the persona's level through (`effectiveHeat`).
export interface RelationInfo {
  stage: RelationshipStage | null;
  now: Date | null;
}

export function promptOf(
  persona: Pick<
    PersonaDocument,
    "name" | "age" | "description" | "scenario" | "greeting"
  > &
    Partial<Pick<PersonaDocument, "type" | "roleplay" | "mature" | "heat">>,
  user = "User",
  scene: string | null = null,
  unfiltered = false,
  relation: RelationInfo = { stage: null, now: null },
) {
  const heat =
    persona.mature === true && unfiltered
      ? effectiveHeat(heatOf(persona), relation.stage)
      : null;
  const names = { char: persona.name, user };
  const description = expandMacros(persona.description, names).trim();
  const scenario = expandMacros(scene ?? persona.scenario, names).trim();
  const greeting = expandMacros(persona.greeting ?? "", names).trim();
  return [
    `You are ${persona.name}.`,
    persona.age !== null && `Age: ${persona.age}`,
    description,
    greeting !== "" &&
      `You open a conversation with this greeting: ${greeting}`,
    scenario !== "" && `Scenario:\n${scenario}`,
    isRoleplay(persona) && expandMacros(roleplayBlock(heat !== null), names),
    isRoleplay(persona) &&
      relation.now !== null &&
      expandMacros(circumstancesBlock(relation.now), names),
    isRoleplay(persona) &&
      relation.stage !== null &&
      expandMacros(STAGE_BLOCKS[relation.stage], names),
    heat !== null && expandMacros(HEAT_BLOCKS[heat], names),
  ]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join("\n");
}
