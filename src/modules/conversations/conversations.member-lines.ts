import type { ModelEvent } from "@softistx/ai-core";

// A local model does not always keep the roleplay convention, whatever the
// prompt says. These pure helpers set a reply's lines right, line by line:
// - a line written as the member (`**Steve :** Hi!`) is dropped: the
//   character never speaks for the member;
// - the character's own name marker (`**Sophie :**`) is removed: a
//   single-character persona uses none (a duo's speakers, named apart from the
//   persona, keep theirs);
// - a bare narration line (`Elle respire profondément.`, `Sophie sourit.`) is
//   put between asterisks: plain text is speech only.
// They run on the stream as it comes and on the past replies a request
// carries, so the model stops copying its own slips.

export interface RoleplayNames {
  user: string;
  char: string;
}

const normalise = (text: string) =>
  text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ");

const markersOf = (name: string) => {
  const n = normalise(name.trim());
  return n ? [`**${n} :`, `**${n}:`, `**${n}**`] : [];
};

// Third-person openings that are narration, never speech.
const NARRATION_OPENINGS = [
  "elle ",
  "il ",
  "elles ",
  "ils ",
  "sa ",
  "son ",
  "ses ",
  "she ",
  "he ",
  "her ",
  "his ",
];

type Verdict = "undecided" | "member" | "self" | "narration" | "speech";

function judge(
  line: string,
  member: readonly string[],
  self: readonly string[],
  openings: readonly string[],
): Verdict {
  const head = normalise(line.trimStart());
  if (member.some((marker) => head.startsWith(marker))) return "member";
  if (self.some((marker) => head.startsWith(marker))) return "self";
  if (openings.some((opening) => head.startsWith(opening))) return "narration";
  const pending = [...member, ...self, ...openings].some((prefix) =>
    prefix.startsWith(head),
  );
  return pending ? "undecided" : "speech";
}

// The state machine both helpers share: `push` takes raw text and returns the
// text to send now; `end` returns what the last line still held back.
export class RoleplayLines {
  private readonly member: string[];
  private readonly self: string[];
  private readonly openings: string[];
  private line = ""; // the current line's text held back
  private state: "undecided" | "speech" | "narration" | "drop" | "marker" =
    "undecided";
  private sent = false;
  private breaks = "";
  private spaces = ""; // a narration line's trailing spaces, held back
  private out = "";

  constructor(names: RoleplayNames) {
    this.member = markersOf(names.user);
    const char = normalise(names.char.trim());
    const sameName = normalise(names.user.trim()) === char;
    this.self = sameName ? [] : markersOf(names.char);
    this.openings = [
      ...NARRATION_OPENINGS,
      ...(char && !sameName ? [`${char} `] : []),
    ];
  }

  private add(text: string) {
    if (!text) return;
    this.out += this.sent ? this.breaks.slice(0, 2) + text : text;
    this.breaks = "";
    this.sent = true;
  }

  private decide() {
    const verdict = judge(this.line, this.member, this.self, this.openings);
    if (verdict === "undecided") return;
    if (verdict === "member") {
      this.state = "drop";
    } else if (verdict === "self") {
      this.state = "marker";
    } else if (verdict === "narration") {
      this.state = "narration";
      this.add(`*${this.line.trimStart()}`);
    } else {
      this.state = "speech";
      this.add(this.line);
    }
    this.line = "";
  }

  private endLine() {
    if (this.state === "undecided") {
      this.state = "speech";
      if (this.line.trim()) this.add(this.line);
    } else if (this.state === "narration") {
      this.out += "*";
    }
    this.spaces = "";
    if (this.state === "speech" || this.state === "narration") {
      this.breaks += "\n";
    }
    this.line = "";
    this.state = "undecided";
  }

  push(text: string): string {
    this.out = "";
    for (const char of text) {
      if (char === "\n") {
        this.endLine();
      } else if (this.state === "narration" && /\s/.test(char)) {
        this.spaces += char;
      } else if (this.state === "speech" || this.state === "narration") {
        this.add(this.spaces + char);
        this.spaces = "";
      } else if (this.state === "marker") {
        // The rest of the persona's own marker (`**`, `:`, spaces) goes; the
        // speech after it is judged as a line of its own.
        if (!/[*:\s]/.test(char)) {
          this.state = "undecided";
          this.line = char;
          this.decide();
        }
      } else if (this.state === "undecided") {
        this.line += char;
        this.decide();
      }
    }
    return this.out;
  }

  end(): string {
    this.out = "";
    if (this.state === "undecided" && this.line.trim()) {
      this.add(this.line);
    } else if (this.state === "narration") {
      this.out = "*";
    }
    this.spaces = "";
    return this.out;
  }
}

// A finished text set right.
export function roleplayLinesOf(text: string, names: RoleplayNames): string {
  const lines = new RoleplayLines(names);
  return lines.push(text) + lines.end();
}

// The text deltas of a stream set right as they come.
export async function* streamRoleplayLines(
  events: AsyncIterable<ModelEvent>,
  names: RoleplayNames,
): AsyncIterable<ModelEvent> {
  const lines = new RoleplayLines(names);
  for await (const event of events) {
    if (event.type !== "text-delta") {
      yield event;
      continue;
    }
    const text = lines.push(event.text);
    if (text) {
      yield {
        type: "text-delta",
        text,
        ...(event.start && { start: event.start }),
      };
    }
  }
  const rest = lines.end();
  if (rest) yield { type: "text-delta", text: rest };
}
