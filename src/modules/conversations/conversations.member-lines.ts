import type { ModelEvent } from "@softistx/ai-core";

// A roleplay character never speaks for the member. A local model sometimes
// writes the member's lines itself, as another character's (`**Steve :** Hi!`),
// and then copies that habit from its own past replies. These pure helpers
// drop such lines: from the stream as it comes, and from the past replies a
// request carries.

const normalise = (text: string) =>
  text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ");

// The bold markers that open a line spoken as the member: `**Name :**`,
// `**Name:**`, `**Name** :`… compared without case and spacing.
const markersOf = (userName: string) => {
  const name = normalise(userName.trim());
  return name ? [`**${name} :`, `**${name}:`, `**${name}**`] : [];
};

const startsAsMember = (line: string, markers: readonly string[]) => {
  const head = normalise(line.trimStart());
  return markers.some((marker) => head.startsWith(marker));
};

// Whether `line` may still become a member line once more text arrives.
const mayStartAsMember = (line: string, markers: readonly string[]) => {
  const head = normalise(line.trimStart());
  return markers.some((marker) => marker.startsWith(head));
};

// Removes the member's lines from a finished text, and the blank lines they
// leave at its start.
export function withoutMemberLines(text: string, userName: string): string {
  const markers = markersOf(userName);
  if (markers.length === 0) return text;
  const kept = text
    .split("\n")
    .filter((line) => !startsAsMember(line, markers));
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "");
}

// Filters the text deltas of a stream line by line. A line is held back only
// while its start may still be a member marker; once it cannot, it flows
// through, and a member line is swallowed up to its newline.
export async function* streamWithoutMemberLines(
  events: AsyncIterable<ModelEvent>,
  userName: string,
): AsyncIterable<ModelEvent> {
  const markers = markersOf(userName);
  if (markers.length === 0) {
    yield* events;
    return;
  }
  let line = ""; // the current line's text not yet sent
  let state: "undecided" | "keep" | "drop" = "undecided";
  let sent = false; // any text sent yet (leading blank lines are skipped)
  let breaks = ""; // newlines held until the next kept text
  let chunk = ""; // what this delta sends
  const add = (text: string) => {
    if (!text) return;
    chunk += sent ? breaks.slice(0, 2) + text : text;
    breaks = "";
    sent = true;
  };
  for await (const event of events) {
    if (event.type !== "text-delta") {
      yield event;
      continue;
    }
    chunk = "";
    for (const char of event.text) {
      if (char === "\n") {
        if (state === "undecided" && !startsAsMember(line, markers)) add(line);
        if (state !== "drop") breaks += "\n";
        line = "";
        state = "undecided";
      } else if (state === "keep") {
        add(char);
      } else if (state === "undecided") {
        line += char;
        if (startsAsMember(line, markers)) {
          state = "drop";
          line = "";
        } else if (!mayStartAsMember(line, markers)) {
          state = "keep";
          add(line);
          line = "";
        }
      }
    }
    if (chunk) {
      yield {
        type: "text-delta",
        text: chunk,
        ...(event.start && { start: event.start }),
      };
    }
  }
  if (state === "undecided" && line && !startsAsMember(line, markers)) {
    chunk = "";
    add(line);
    if (chunk) yield { type: "text-delta", text: chunk };
  }
}
