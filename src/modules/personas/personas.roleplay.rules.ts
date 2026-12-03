// The roleplay convention of a conversation (docs/spec.md, companions): one
// pure parser the API and the UI share. Speech is plain text; *actions and
// narration* go between single asterisks; ((thoughts)) between double
// parentheses; another character's line starts with its name in bold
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
// member's name), which `promptOf` expands.
export const ROLEPLAY_BLOCK = [
  "Roleplay convention. Follow it in every reply:",
  "- Write speech as plain text. Put {{char}}'s actions and the narration between single asterisks: *{{char}} smiles and sits down.*",
  "- Put {{char}}'s inner thoughts between double parentheses: ((I hope {{user}} stays.))",
  "- When another character speaks, start that line with their name in bold, a colon and a space: **Marc :** Hello there.",
  "- {{user}}'s messages follow the same convention. You see {{user}}'s speech and *actions*; {{user}}'s ((thoughts)) are hidden from you, so never answer them or act as if you knew them.",
  "- Never speak or act for {{user}}.",
  "- Keep every reply as vivid and detailed as the first ones. Each ((thought)) brings something new and specific to this moment (a feeling, a memory, a doubt, a wish), never a thought or a phrase already used.",
].join("\n");

// The note added after the member's last message in each roleplay run (never
// stored): on a long thread, a local model drifts toward copying its own last
// replies (short, identical thoughts) and the system prompt is far behind; a
// reminder at the end keeps the convention close. Same macros as the block.
export const ROLEPLAY_REMINDER =
  "[Note for {{char}}, unseen by {{user}}: stay in character and keep the roleplay convention. Write this reply as richly as the first ones, and give {{char}}'s ((thoughts)) a fresh, specific feeling or idea about this exact moment. Never reuse a thought, a phrase or a sentence shape from earlier replies.]";

// The sampling of a roleplay run on a local model: a repeat penalty over a
// window long enough to span the last replies, and a presence penalty, so the
// model stops looping on the same lines (its defaults have none).
export const ROLEPLAY_SAMPLING = {
  repeat_penalty: 1.08,
  repeat_last_n: 1024,
  presence_penalty: 0.4,
} as const;
