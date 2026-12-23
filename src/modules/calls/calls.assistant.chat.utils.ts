import { isEphemeral } from "../social/ephemeral.rules";
import type { DirectMessageDocument } from "../social/models";
import type { ChatLine } from "../social/persona-answer.utils";

// Whether a message may be a question to a call's assistant: a member's own
// typed, lasting text. A view-once message never reaches a persona.
export const mayAsk = (
  message: Pick<
    DirectMessageDocument,
    "kind" | "personaId" | "viewOnce" | "deletedAt"
  >,
) =>
  message.kind === "TEXT" &&
  message.personaId === null &&
  !message.viewOnce &&
  message.deletedAt === null;

// Where the assistant is when it answers in writing, for its prompt.
export const chatSetting = (input: {
  name: string;
  // The group or channel's name, or null for a 1:1.
  conversation: string | null;
  members: readonly string[];
  spoken?: boolean | undefined;
}) => [
  `You are invited into the call of ${
    input.conversation === null
      ? "a private conversation"
      : `the group chat "${input.conversation}"`
  }, between: ${input.members.join(", ")}.`,
  `${
    input.spoken
      ? "Someone called you by name aloud. Each line is what was said, " +
        "transcribed, prefixed with the speaker's name."
      : "Someone called you by name in its written chat. Each message is " +
        "prefixed with its sender's name."
  } Answer as ${input.name} only, in one message, without a name prefix. ` +
    `${input.spoken ? "Answer in writing, i" : "Answer i"}n the language of the conversation.`,
];

// Which messages of the thread the assistant reads. A disappearing
// conversation gives no context: the question alone. Nothing that disappears,
// and nobody who refused AI, is ever read.
export const threadFilter =
  (askedId: string, ephemeral: boolean, refused: ReadonlySet<string>) =>
  (m: DirectMessageDocument) =>
    String(m._id) === askedId ||
    (!ephemeral &&
      !isEphemeral(m) &&
      (m.personaId !== null || !refused.has(m.senderId)));

// How many sentences said in the call the assistant reads.
export const CAPTION_CONTEXT_LINES = 10;

// What was last said in the call, newest first as read, as lines of a chat;
// by the same rules as a thread, and members' words only.
export function spokenLines(input: {
  found: readonly { _id: unknown; speakerId: string; text: string }[];
  askedId: string;
  ephemeral: boolean;
  refused: ReadonlySet<string>;
  names: ReadonlyMap<string, string>;
  unseal: (context: string, sealed: string) => string | null;
}): ChatLine[] {
  const { names, refused } = input;
  return input.found
    .filter(
      (line) =>
        String(line._id) === input.askedId ||
        (!input.ephemeral &&
          names.has(line.speakerId) &&
          !refused.has(line.speakerId)),
    )
    .reverse()
    .map((line) => ({
      own: false,
      from: names.get(line.speakerId) ?? "Someone",
      body: input.unseal(String(line._id), line.text) ?? "",
    }));
}
