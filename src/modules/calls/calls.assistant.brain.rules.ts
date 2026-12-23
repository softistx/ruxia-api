import type { Message } from "@softistx/ai-core";
import { z } from "zod";
import { brainRequest } from "../voice/voice.brain.rules";

// A turn of the assistant in a call, as the voice agent posts it: the voice
// brain's body, with who spoke, the name it was addressed by (absent in a
// follow-up) and what was said just before.
export const assistantTurnRequest = brainRequest.extend({
  speaker: z.string().min(1).max(100),
  addressed: z.string().max(100).optional(),
  context: z
    .array(
      z.object({
        speaker: z.string().max(100),
        text: z.string().max(4000),
      }),
    )
    .max(20)
    .optional(),
});

export const ASSISTANT_TURN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// How long after a speaker's turn a sentence of theirs without the name still
// counts as a follow-up.
export const ASSISTANT_FOLLOW_UP_WINDOW_MS = 60_000;
export const ASSISTANT_TURN_HISTORY = 10;
export const ASSISTANT_ANSWER_TOKENS = 300;
export const ASSISTANT_ANSWER_TIMEOUT_MS = 60_000;

export const VOICE_CALL_INSTRUCTIONS =
  "You are in a live voice call with several people. Your answer is read " +
  "aloud: reply briefly, in plain spoken sentences, without actions, " +
  "narration, thoughts, lists or formatting. Each message is prefixed with " +
  "its speaker's name; answer as yourself only, without a name prefix, in " +
  "the language of the conversation.";

export type BrainLine = { name: string; text: string };
export type PastTurn = BrainLine & { answer: string };

// The chat a turn is answered from: the earlier turns, what was heard just
// before, then the sentence itself. Consecutive lines of the others are one
// message.
export function turnMessages(
  past: readonly PastTurn[],
  heard: readonly BrainLine[],
  now: BrainLine,
): Message[] {
  const out: Message[] = [];
  const add = (role: "user" | "assistant", text: string) => {
    const part = out.at(-1)?.role === role ? out.at(-1)?.parts[0] : undefined;
    if (part?.type === "text") part.text += `\n${text}`;
    else out.push({ role, parts: [{ type: "text", text }] });
  };
  for (const turn of past) {
    add("user", `${turn.name}: ${turn.text}`);
    if (turn.answer !== "") add("assistant", turn.answer);
  }
  for (const line of [...heard, now]) add("user", `${line.name}: ${line.text}`);
  return out;
}

// Drops the ((thoughts)) from a text that arrives in pieces, so that none is
// ever spoken: `push` answers what of the text can be said so far, `end` the
// rest.
export function thoughtFilter() {
  let held = "";
  let inside = false;
  const push = (chunk: string) => {
    held += chunk;
    let out = "";
    for (;;) {
      const at = held.indexOf(inside ? "))" : "((");
      if (at === -1) break;
      if (!inside) out += held.slice(0, at);
      held = held.slice(at + 2);
      inside = !inside;
    }
    // A bracket at the end may open or close a thought with the next piece.
    const last = held.endsWith(inside ? ")" : "(") ? 1 : 0;
    if (!inside) out += held.slice(0, held.length - last);
    held = held.slice(held.length - last);
    return out;
  };
  const end = () => (inside ? "" : held);
  return { push, end };
}
