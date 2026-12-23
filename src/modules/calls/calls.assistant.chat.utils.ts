import type { DirectMessageDocument } from "../social/models";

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
}) => [
  `You are invited into the call of ${
    input.conversation === null
      ? "a private conversation"
      : `the group chat "${input.conversation}"`
  }, between: ${input.members.join(", ")}.`,
  "Someone called you by name in its written chat. Each message is prefixed " +
    `with its sender's name. Answer as ${input.name} only, in one message, ` +
    "without a name prefix. Answer in the language of the conversation.",
];
