import type { ReplyLength } from "./models";

// The length a persona's replies take: what the member chose, else short for a
// companion (a text-message chat) and normal for an assistant. A document that
// predates the field reads the default.
export const replyLengthOf = (persona: {
  type?: "assistant" | "companion";
  replyLength?: ReplyLength | null;
}): ReplyLength =>
  persona.replyLength ?? (persona.type === "companion" ? "short" : "normal");

// What a length asks of a run: one line of instruction for the system prompt
// and a token ceiling as a safety net (null: none). Long has neither.
export const REPLY_LENGTH_PLANS: Record<
  ReplyLength,
  { instruction: string | null; maxTokens: number | null }
> = {
  short: {
    instruction:
      "Reply in 1 to 3 short sentences, like a text message, unless you are explicitly asked for more.",
    maxTokens: 400,
  },
  normal: {
    instruction: "Keep replies to a few short paragraphs at most.",
    maxTokens: 1200,
  },
  long: { instruction: null, maxTokens: null },
};
