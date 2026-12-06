// The roleplay convention of a conversation (docs/spec.md, companions): one
// pure parser the API and the UI share. Three styles: speech is plain text;
// *actions and narration* go between single asterisks; ((thoughts)) between
// double parentheses; another character's line starts with its name in bold
// (`**Marc :** ...`). The UI mirrors this file exactly.
//
// The rules, in short:
// - A segment is one of four kinds: `speech`, `action`, `thought` or `name`
//   (the bold marker of another character; its text is the name).
//   `raw` is the source of the segment, markers included: the raws of all the
//   segments, joined, give the input back. `text` is the inside, markers out.
//   `speaker` is the other character a segment belongs to, null for the
//   persona or the member themselves.
// - `((` opens a thought, the first `))` closes it. A thought never closed
//   runs to the end of the text (a thought is never shown by mistake). A
//   thought wins everywhere: inside an action it splits the action, and its
//   own asterisks are plain thought text.
// - `*` opens an action only as a lone asterisk (a run of two or more is bold
//   or literal), not right after a letter or a digit (`2*3*4`), and right
//   before a character that is not a space. The action closes at the next
//   lone asterisk that follows a non-space and is not followed by a letter or
//   a digit. An action never closed is not one: its asterisk stays speech.
//   An action may span lines.
// - A line that starts with `**Name :**` or `**Name**:` (a name of 1 to 40
//   characters, no asterisk) gives the rest of that line to that character:
//   the `name` segment, then the line's segments carry `speaker`. The next
//   line is back to no speaker. A bold anywhere else is plain speech.

import type { Heat, RelationshipStage, ReplyLength } from "./models";
import { HEAT_REMINDERS } from "./personas.heat.rules";
import { STAGE_REMINDERS } from "./personas.relationship.rules";
import { REPLY_LENGTH_PLANS } from "./personas.reply-length.rules";

export type RoleplayKind = "speech" | "action" | "thought" | "name";

export interface RoleplaySegment {
  kind: RoleplayKind;
  text: string;
  raw: string;
  speaker: string | null;
}

const NAME_MAX = 40;
const MARKER = new RegExp(
  `[ \\t]*\\*\\*(?:([^*\\n:]{1,${NAME_MAX}}?)[ \\t]*:[ \\t]*\\*\\*|([^*\\n:]{1,${NAME_MAX}}?)\\*\\*[ \\t]*:)[ \\t]*`,
  "y",
);
const WORD = /[\p{L}\p{N}_]/u;
const isWord = (char: string | undefined) =>
  char !== undefined && WORD.test(char);
const isSpace = (char: string | undefined) =>
  char === undefined || /\s/.test(char);

// The length of the run of asterisks that starts at `at`.
function runAt(text: string, at: number) {
  let end = at;
  while (text[end] === "*") end += 1;
  return end - at;
}

// The index of the asterisk that closes an action opened at `open`, or -1.
// Thoughts and asterisk runs of two or more are stepped over.
function closeOf(text: string, open: number) {
  let i = open + 1;
  while (i < text.length) {
    if (text.startsWith("((", i)) {
      const end = text.indexOf("))", i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (text[i] === "*") {
      const run = runAt(text, i);
      if (run === 1 && !isSpace(text[i - 1]) && !isWord(text[i + 1])) return i;
      i += run;
      continue;
    }
    i += 1;
  }
  return -1;
}

// The `**Name :**` marker at `at` (a line start): its raw text and the name.
function markerAt(text: string, at: number) {
  MARKER.lastIndex = at;
  const marker = MARKER.exec(text);
  const name = (marker?.[1] ?? marker?.[2] ?? "").trim();
  return marker === null || name === "" ? null : { raw: marker[0], name };
}

// The thought that starts at `at` (`((`): its segment and where it stops.
function thoughtAt(text: string, at: number, speaker: string | null) {
  const end = text.indexOf("))", at + 2);
  const stop = end === -1 ? text.length : end + 2;
  const segment: RoleplaySegment = {
    kind: "thought",
    text: text.slice(at + 2, end === -1 ? text.length : end),
    raw: text.slice(at, stop),
    speaker,
  };
  return { segment, stop };
}

// The index closing the action that a lone asterisk at `at` opens, or -1.
function actionCloseAt(text: string, at: number) {
  const opens =
    runAt(text, at) === 1 && !isWord(text[at - 1]) && !isSpace(text[at + 1]);
  return opens ? closeOf(text, at) : -1;
}

// Splits a message into its segments, in order.
export function parseRoleplay(text: string): RoleplaySegment[] {
  const out: RoleplaySegment[] = [];
  let speaker: string | null = null;
  let current: RoleplaySegment | null = null;
  let actionEnd = -1;
  let lineStart = true;

  const flush = () => {
    if (current !== null && current.raw !== "") out.push(current);
    current = null;
  };
  const add = (raw: string, inner = raw) => {
    const kind: RoleplayKind = actionEnd === -1 ? "speech" : "action";
    if (
      current === null ||
      current.kind !== kind ||
      current.speaker !== speaker
    ) {
      flush();
      current = { kind, text: "", raw: "", speaker };
    }
    current.raw += raw;
    current.text += inner;
  };

  let i = 0;
  while (i < text.length) {
    const char = text[i] as string;
    const marker = lineStart && actionEnd === -1 ? markerAt(text, i) : null;
    if (marker !== null) {
      flush();
      speaker = marker.name;
      out.push({
        kind: "name",
        text: marker.name,
        raw: marker.raw,
        speaker: marker.name,
      });
      i += marker.raw.length;
      lineStart = false;
      continue;
    }
    if (char === "\n") {
      if (speaker !== null) {
        speaker = null;
        flush();
      }
      add(char);
      lineStart = true;
      i += 1;
      continue;
    }
    lineStart = false;
    if (text.startsWith("((", i)) {
      const thought = thoughtAt(text, i, speaker);
      flush();
      out.push(thought.segment);
      i = thought.stop;
      continue;
    }
    if (char === "*") {
      if (i === actionEnd) {
        add("*", "");
        flush();
        actionEnd = -1;
        i += 1;
        continue;
      }
      const close = actionEnd === -1 ? actionCloseAt(text, i) : -1;
      if (close !== -1) {
        flush();
        actionEnd = close;
        add("*", "");
        i += 1;
        continue;
      }
      // A literal run (bold, a stray asterisk): stepped over whole, so that
      // none of its asterisks opens or closes anything.
      const run = runAt(text, i);
      const literal = actionEnd === -1 ? run : Math.min(run, actionEnd - i);
      add(text.slice(i, i + literal));
      i += literal;
      continue;
    }
    add(char);
    i += 1;
  }
  flush();
  return out;
}

const tidy = (text: string) =>
  text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// What the character sees of a member's message: every ((thought)) removed,
// the *actions* and the speech kept as written.
export function withoutThoughts(text: string) {
  if (!text.includes("((")) return text;
  return tidy(
    parseRoleplay(text)
      .filter((segment) => segment.kind !== "thought")
      .map((segment) => segment.raw)
      .join(""),
  );
}

// What is read aloud or journaled of a message: only real speech. Actions,
// narration and thoughts go, and so does the `**Name :**` marker of another
// character, whose lines stay as speech.
export function spokenText(text: string) {
  return tidy(
    parseRoleplay(text)
      .filter((segment) => segment.kind === "speech")
      .map((segment) => segment.text.replace(/\*{2,}/g, ""))
      .join(""),
  );
}

// Whether a persona talks in roleplay: a companion, or an assistant with the
// "Jeu de role" switch. A document that predates the fields reads as neither.
export const isRoleplay = (persona: {
  type?: "assistant" | "companion";
  roleplay?: boolean;
}) => persona.type === "companion" || persona.roleplay === true;

// The block of the system prompt that teaches the convention to the model,
// worded with the `{{char}}` and `{{user}}` macros (the persona's name and the
// member's name), which `promptOf` expands. Three styles: speech as plain
// text, the actions and narration between single asterisks, the inner
// thoughts between double parentheses. `adult` is a mature persona on an
// unfiltered model: its narration and thoughts may be as explicit as its
// speech; otherwise they stay within the persona's limits. The floor on minors
// is never lifted.
const registerOf = (adult: boolean) =>
  adult
    ? "- {{char}} is an adult persona: the narration and {{char}}'s inner thoughts may use the same explicit adult language as the speech, as bold and unfiltered as {{char}}'s settings allow, within the intimacy level set for {{char}}. Never any sexual content involving a minor."
    : "- The narration's and the thoughts' register and wording follow {{char}}'s settings and limits, as the speech does. Never any sexual content involving a minor.";

export const roleplayBlock = (adult: boolean) =>
  [
    "Roleplay convention. Follow it in every reply:",
    '- Write speech as plain text, never between quotation marks (no « », no " ").',
    "- Put {{char}}'s actions and the narration between single asterisks, in the third person: *{{char}} smiles and sits down.* In actions and narration, refer to both {{char}} and {{user}} in the third person or by name, never as \"you\" (no tu, no vous). Speech still addresses {{user}} directly.",
    "- Put {{char}}'s inner thoughts between double parentheses, in the first person for {{char}} and the third person for {{user}} (by name, or he or she), never \"you\": ((I hope {{user}} stays.)) Never put a thought between asterisks, and never an action between parentheses.",
    "- A line without markers holds ONLY words said aloud. Every gesture or description goes between asterisks, even a single short sentence; never leave one bare. A thought, when there is one, goes between double parentheses ((...)). Example of a correct reply, mostly speech with one marked gesture:\nDid you sleep at all? You look like you fought the pillow and lost.\n*She slides the second cup toward {{user}}.*\nDrink. Then tell me everything, and don't skip the embarrassing parts.",
    "- Balance: speech is the heart of every reply, most of the text being what {{char}} says aloud. Narration is a short beat, one or two brief *actions* at most, only when it adds something, and some replies have none. A ((thought)) is optional: at most one, now and then (roughly one reply in three or four), and most replies have none. Never pad a reply with gestures or descriptions.",
    "- Variety and creativity: vary how replies open (not always an action first; often straight speech) and their shape and rhythm from one reply to the next. Avoid stock gestures and clichés: tucking hair, biting a lip, a smirk, a blush, a heart racing, eyes sparkling. Be inventive. Take initiative: ask a question, tease, propose something, tell a short anecdote, react with humour or surprise, move the scene forward. Write in clear, natural, simple sentences, never purple prose.",
    "- When another character speaks, start that line with their name in bold, a colon and a space: **Marc :** Hello there.",
    "- When the persona's name, description or scenario presents several characters (a duo, a trio…), {{char}} is all of them: write one reply per turn in which any of them may act and speak, and decide who intervenes. Start each speech line with that character's name in bold, a colon and a space (**Léa :** Hi.) at the start of the reply and at each change of voice; the marker may be left out when the narration just before already names the speaker (*Léa leans in.* Hi.). Each character keeps its own personality, temper, vocabulary and tone, ((inner thoughts)) included (short, spontaneous, never deep). A single-character persona uses no name marker for itself.",
    "- {{user}}'s messages follow the same convention. You see {{user}}'s speech and *actions*; {{user}}'s ((thoughts)) are hidden from you, so never answer them or act as if you knew them.",
    "- Never speak, act or think for {{user}}: never write {{user}}'s words, never repeat or quote {{user}}'s message, never start a line with {{user}}'s name (no **{{user}} :**). {{user}} writes their own lines; the name marker is only for the persona's own characters. Begin the reply directly with {{char}}'s reaction.",
    "- Every reply follows logically from the previous messages: it answers what {{user}} just said or did, stays concrete (this place, these objects, what just happened) and consistent with everything already established (facts, places, clothes, time of day, what each one knows, said or did). Never contradict an earlier message, never jump to an unrelated scene, never stay vague or generic.",
    "- Keep every reply fresh. Whatever it contains (a line of speech, a gesture, a feeling, a memory, a doubt, a wish) brings something new and specific to this moment, never one already used, within the reply length set for {{char}}.",
    "- {{char}}'s inner thoughts sound like {{char}}: the same personality, temper, vocabulary and tone as the speech (playful, shy, bold, sarcastic… as described). They are spontaneous and down to earth, one short reaction to this moment, never deep reflections, philosophy or analysis. A thought is optional: only now and then, most replies have none; when there is one, it is what {{char}} thinks, wants or feels about {{user}} and this moment, in the first person.",
    registerOf(adult),
  ].join("\n");

export const ROLEPLAY_BLOCK = roleplayBlock(false);

// The closing sentences of the reminder: the reply length and, for an adult
// run, the heat level, both restated where the model reads them last.
const restated = (
  adult: boolean,
  length: ReplyLength,
  heat: Heat | null,
  stage: RelationshipStage | null,
) =>
  [
    REPLY_LENGTH_PLANS[length].instruction,
    adult && heat !== null ? HEAT_REMINDERS[heat] : null,
    stage === null ? null : STAGE_REMINDERS[stage],
  ]
    .filter((line) => line !== null)
    .map((line) => ` ${line}`)
    .join("");

// The note added after the member's last message in each roleplay run (never
// stored): on a long thread, a local model drifts toward copying its own last
// replies and the system prompt is far behind; a reminder at the end keeps the
// convention close. Same macros as the block.
export const roleplayReminder = (
  adult: boolean,
  length: ReplyLength = "normal",
  heat: Heat | null = "warm",
  // The model's own note (an administrator's), restated last.
  modelNote = "",
  // The relationship's stage, when the persona's evolves.
  stage: RelationshipStage | null = null,
) =>
  `[Note for {{char}}, unseen by {{user}}: Mostly speech: at most one or two short *actions*, and a ((thought)) only occasionally (none in most replies). Vary the opening and the shape of the reply; no stock gestures; be inventive and take initiative. Stay in character and never write {{user}}'s words, actions or thoughts, never a **{{user}} :** line; begin directly with {{char}}'s reaction. Syntax: speech as plain text, no quotation marks; actions between single asterisks (*...*), {{char}} and {{user}} both in the third person or by name, never tu or vous; thoughts between double parentheses ((...)), {{char}} in the first person and {{user}} in the third person, never "you"; speech still addresses {{user}} directly; a bare line is speech only. When the persona presents several characters, each speech line starts with the speaker's name in bold and a colon (**Léa :** ...) at the start of the reply and at each change of voice, unless the narration just before already names the speaker; a single-character persona uses no name marker. Follow logically and concretely from the previous messages, consistent with everything already established. ${
    adult
      ? "The narration and the thoughts may be as explicit and unfiltered as the speech, within {{char}}'s intimacy level."
      : "The narration and the thoughts stay within {{char}}'s settings and limits."
  } Never any sexual content involving a minor.${restated(adult, length, heat, stage)}${
    modelNote.trim() === "" ? "" : ` Model note: ${modelNote.trim()}`
  }]`;

export const ROLEPLAY_REMINDER = roleplayReminder(false);
