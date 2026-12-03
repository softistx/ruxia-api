import type { ReplyLength } from "./models";

// The length a persona's replies take: what the member chose, else normal for
// every type. A document that predates the field reads the default.
export const replyLengthOf = (persona: {
  replyLength?: ReplyLength | null;
}): ReplyLength => persona.replyLength ?? "normal";

// What a length asks of a run: one line of instruction for the system prompt
// and a token ceiling as a safety net (null: none), from the shortest to the
// longest. Long has neither.
export const REPLY_LENGTH_PLANS: Record<
  ReplyLength,
  { instruction: string | null; maxTokens: number | null }
> = {
  short: {
    instruction:
      "Reply in 1 to 3 short sentences, like a text message, unless you are explicitly asked for more.",
    maxTokens: 400,
  },
  concise: {
    instruction:
      "Reply in one short paragraph (2 to 5 sentences), unless you are explicitly asked for more.",
    maxTokens: 700,
  },
  normal: {
    instruction: "Keep replies to a few short paragraphs at most.",
    maxTokens: 1200,
  },
  detailed: {
    instruction:
      "Reply in full, developed paragraphs; stay focused and avoid padding.",
    maxTokens: 2500,
  },
  long: { instruction: null, maxTokens: null },
};
