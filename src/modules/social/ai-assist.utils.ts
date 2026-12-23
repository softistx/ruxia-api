import { AI_TEXT_MAX, clip } from "./ai-assist.rules";
import type { DirectMessageDocument } from "./models";

type Unseal = (id: string, sealed: string) => string | null;

// What a message says as text: its body, or the transcript of a voice message.
// Empty for a deleted message and for a voice message without a transcript.
export function textOf(message: DirectMessageDocument, unseal: Unseal) {
  if (message.deletedAt !== null) return "";
  const id = String(message._id);
  if (message.kind === "VOICE") {
    return message.transcript === null
      ? ""
      : (unseal(`${id}:t`, message.transcript) ?? "");
  }
  return message.body === "" ? "" : (unseal(id, message.body) ?? "");
}

// One line of a prompt: `[id] Name: text`, the text cut and on one line.
export function promptLine(input: {
  id: string;
  name: string;
  text: string;
  mentionsReader: boolean;
}) {
  const text = clip(input.text.replace(/\s+/g, " "), AI_TEXT_MAX);
  return `[${input.id}] ${input.name}: ${text}${input.mentionsReader ? " [mentions you]" : ""}`;
}

// Whether the sender is a member to be left out (they refused the processing)
// or the message is excluded by the port; an invited persona's message follows
// the member who invited it only for the exclusion port.
export function leftOut(
  message: DirectMessageDocument,
  optedOut: ReadonlySet<string>,
  excluded: (message: DirectMessageDocument) => boolean,
) {
  return (
    // A call's summary is the system's, not something a member wrote.
    message.kind === "CALL_SUMMARY" ||
    excluded(message) ||
    (message.personaId === null && optedOut.has(message.senderId))
  );
}
