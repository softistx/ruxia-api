import type { Message, Part } from "@softistx/ai-core";
import type { StoredMessage } from "@softistx/ai-memory";
import { isAttachment, standIn } from "../attachments";
import { withoutThoughts } from "../personas";
import type { MessageDocument, MessageTurn, StoredPart } from "./models";

// The stored parts are the SDK's `Part`s, flat: the cast only widens a tool
// error's `code` (a string here, the SDK's wire code there).
// An attachment reference is not the SDK's: it reads as its name (the summary of
// an older part of the conversation sees no file), and `expand` gives the
// model the real parts when a call is made.
const asParts = (parts: readonly StoredPart[]) =>
  parts.map((part) =>
    isAttachment(part) ? standIn(part) : part,
  ) as unknown as Part[];

const isToolPart = (part: StoredPart) =>
  part.type === "server-tool" ||
  part.type === "tool-call" ||
  part.type === "tool-result" ||
  part.type === "proposed-action";

// A past answer's thinking is never sent back. A provider signs a thinking
// block against the exact prompt before it (system prompt included): once
// that prefix changes (the reply length, the persona, the member's name, the
// memory, a fold's summary) Anthropic refuses the whole request (400, "the
// block is bound to a different conversation"), and every later send of the
// conversation fails. It is not needed either: a provider only reads the
// thinking of the turn it is answering (a run's own tool loop, which keeps it
// in memory). Stored, it stays shown to the member.
const isThinking = (part: StoredPart) => part.type === "thinking";

// The SDK messages a stored message stands for. A run's answer keeps its
// `turns` (assistant, tool, assistant...), so a tool call stays next to its
// result as a provider requires. A message with no turns, or whose turns do
// not add up to its parts, is one message with its tool parts left out: they
// were stored flat, which a provider's history refuses. Thinking is left out
// (`isThinking`), and a turn left with nothing is not sent.
export function turnsOfDoc(
  doc: Pick<MessageDocument, "role" | "parts" | "turns">,
): Message[] {
  const total = doc.turns.reduce((sum, turn) => sum + turn.count, 0);
  if (doc.turns.length > 0 && total === doc.parts.length) {
    let at = 0;
    return doc.turns.flatMap((turn) => {
      const parts = doc.parts
        .slice(at, at + turn.count)
        .filter((part) => !isThinking(part));
      at += turn.count;
      return parts.length === 0
        ? []
        : [{ role: turn.role, parts: asParts(parts) }];
    });
  }
  const parts = asParts(
    doc.parts.filter((part) => !isToolPart(part) && !isThinking(part)),
  );
  return parts.length === 0 ? [] : [{ role: doc.role, parts }];
}

// The grouping of a run's messages, for `MessageTurn`s: images are not stored,
// so they are not counted.
export const turnsOf = (messages: readonly Message[]): MessageTurn[] =>
  messages.flatMap((message) => {
    const count = message.parts.filter((part) => part.type !== "image").length;
    return count > 0 &&
      (message.role === "assistant" || message.role === "tool")
      ? [{ role: message.role, count }]
      : [];
  });

// The path root -> leaf as the model reads it, with `preface` (what a decided
// action tells the model, by the id of the member's message it joins) at the
// head of that message. A message with nothing to say is left out: providers
// refuse it.
export const toModelMessages = (
  path: readonly MessageDocument[],
  preface: ReadonlyMap<string, Part[]> = new Map(),
): Message[] =>
  path.flatMap((doc) => {
    const messages = turnsOfDoc(doc);
    const lead = preface.get(String(doc._id));
    const first = messages[0];
    if (lead === undefined || first === undefined) return messages;
    return [
      { ...first, parts: [...lead, ...first.parts] },
      ...messages.slice(1),
    ];
  });

// The path as the memory package reads a thread: 1-based position, the
// conversation as the thread. A message is one stored message per SDK message
// (`id` the document's, `#<n>` after it when a run's answer holds several), with
// `preface` at the head of the member's message it joins. A message with
// nothing to say is left out, as from the model's messages.
export const toStored = (
  path: readonly MessageDocument[],
  preface: ReadonlyMap<string, Part[]> = new Map(),
): StoredMessage[] =>
  path
    .flatMap((doc) => {
      const messages = toModelMessages([doc], preface);
      return messages.map((message, index) => ({
        id: messages.length > 1 ? `${doc._id}#${index}` : String(doc._id),
        threadId: String(doc.conversationId),
        message,
        createdAt: doc.createdAt.getTime(),
      }));
    })
    .map((stored, index) => ({ ...stored, seq: index + 1 }));

// The id of the document behind a stored message's id (`<id>` or `<id>#<n>`).
export const docIdOf = (storedId: string) => storedId.split("#")[0] ?? storedId;

// The message a fold's summary is stored on: the document of the last stored
// message it covers, when that is the document's last turn. A fold that ends
// inside an answer's turns is stored on none: the summary then serves this run
// only, because a sibling branch under the document before it would read a
// summary that covers part of an answer it does not have.
export function summaryAnchor(
  path: readonly MessageDocument[],
  throughId: string,
): string | undefined {
  const id = docIdOf(throughId);
  const doc = path.find((candidate) => String(candidate._id) === id);
  if (doc === undefined) return undefined;
  const turn = throughId.includes("#") ? Number(throughId.split("#")[1]) : 0;
  return turn >= turnsOfDoc(doc).length - 1 ? id : undefined;
}

// The note a context that would start on an answer is given as its first turn.
export const SUMMARY_NOTE = "(Earlier conversation summarised above.)";

// A provider's history starts on a member's turn. A leading `tool` turn is
// dropped when the call it answers was folded (nothing is orphaned); a context
// that then starts on an assistant turn is given a short synthetic member turn
// before it, so no answer text is lost.
export function startOnMember(messages: readonly Message[]): Message[] {
  const at = messages.findIndex((message) => message.role !== "tool");
  const kept = at === -1 ? [] : messages.slice(at);
  const first = kept[0];
  if (first === undefined || first.role !== "assistant") return kept;
  return [
    { role: "user", parts: [{ type: "text", text: SUMMARY_NOTE }] },
    ...kept,
  ];
}

// The path as a roleplay character reads it: the member's legacy ((thoughts)) are
// taken out of their text parts (their *actions* stay), and a member message
// left with nothing says "..." so its turn is not lost. The stored messages
// are untouched; only the copies the model reads change.
export const withoutMemberThoughts = (
  path: readonly MessageDocument[],
): MessageDocument[] =>
  path.map((doc) => {
    if (doc.role !== "user") return doc;
    const parts = doc.parts.flatMap((part): StoredPart[] => {
      if (part.type !== "text" || !("text" in part)) return [part];
      const text = withoutThoughts(String(part.text));
      return text === "" ? [] : [{ ...part, text }];
    });
    return {
      ...doc,
      parts: parts.length > 0 ? parts : [{ type: "text", text: "..." }],
    };
  });
