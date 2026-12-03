import { costOf } from "@softistx/ai-anthropic";
import {
  type AgentEvent,
  addUsage,
  costOfUsage,
  emptyUsage,
  FREE_PRICE,
  type Message,
  type ModelPrice,
  type Usage,
} from "@softistx/ai-core";
import type { GraphQLError } from "graphql";
import { anySexualMinorContent } from "../../shared/minors";
import { estimateAttachment, isAttachment } from "../attachments";
import type { ModelDocument } from "../models";
import { companionThread, minorContent } from "./conversations.errors";
import type { MessageDocument, MessageUsage, StoredPart } from "./models";

// The most searches Claude's own web search tool runs in one call, and the name
// of the search tool of a run on an Ollama model (`searxngSearchTool`'s default,
// which the citations and the usage count read).
export const WEB_SEARCH_MAX_USES = 5;
// The most billed searches one run makes at the provider, over all its steps
// (a run may take up to 8 model calls of `WEB_SEARCH_MAX_USES` each).
export const RUN_WEB_SEARCH_MAX = 10;
export const WEB_SEARCH_TOOL = "web_search";

// The text parts, joined: what a message says.
export const joinedText = (parts: readonly StoredPart[]) =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

// A plain text message of the SDK.
export const textMessage = (role: Message["role"], text: string): Message => ({
  role,
  parts: [{ type: "text", text }],
});

// What the attachments of these messages add to the context, estimated
// (`estimateAttachment`): reserved from the compaction budget.
export const attachmentTokens = (path: readonly MessageDocument[]) =>
  path
    .flatMap((message) => message.parts.filter(isAttachment))
    .reduce((sum, part) => sum + estimateAttachment(part), 0);

// The parts a run's messages add, flat and in order (images are not stored).
export const partsOf = (messages: readonly Message[]): StoredPart[] =>
  messages.flatMap((message) =>
    message.parts.filter((part) => part.type !== "image"),
  ) as unknown as StoredPart[];

// What a run wrote before it ended, from its events: the text and thinking
// deltas, `start` opening a new part, a redacted block a part of its own.
export function partialParts(events: readonly AgentEvent[]): StoredPart[] {
  const parts: StoredPart[] = [];
  for (const event of events) {
    if (event.type !== "text-delta" && event.type !== "thinking-delta") {
      continue;
    }
    const last = parts.at(-1);
    const type = event.type === "text-delta" ? "text" : "thinking";
    if (event.type === "thinking-delta" && event.redacted !== undefined) {
      parts.push({ type: "thinking", text: "", redacted: event.redacted });
    } else if (last?.type === type && event.start !== true) {
      last.text += event.text;
      if (last.type === "thinking" && event.type === "thinking-delta") {
        if (event.signature !== undefined) last.signature = event.signature;
      }
    } else if (event.type === "text-delta") {
      parts.push({ type: "text", text: event.text });
    } else {
      parts.push({
        type: "thinking",
        text: event.text,
        ...(event.signature !== undefined && { signature: event.signature }),
      });
    }
  }
  return parts;
}

// What the steps of a run that threw had used: the sum of its `usage` events
// (one per ended step), null when none ended.
export function usageOfEvents(events: readonly AgentEvent[]): Usage | null {
  let total: Usage | null = null;
  for (const event of events) {
    if (event.type === "usage") {
      total = addUsage(total ?? emptyUsage(), event.usage);
    }
  }
  return total;
}

// The searches a run made with the `web_search` tool (an Ollama model's: Claude's
// own searches are counted by the provider, in `Usage.webSearches`).
const toolSearches = (messages: readonly Message[]) =>
  messages.reduce(
    (sum, message) =>
      sum +
      message.parts.filter(
        (part) => part.type === "tool-call" && part.name === WEB_SEARCH_TOOL,
      ).length,
    0,
  );

// The usage a message keeps: the provider's counts, and the searches the run
// made as a tool (`messages` are the run's own).
export const usageOf = (
  usage: Usage,
  messages: readonly Message[] = [],
): MessageUsage => ({
  inputTokens: usage.inputTokens,
  outputTokens: usage.outputTokens,
  cacheReadTokens: usage.cacheReadTokens,
  cacheWriteTokens: usage.cacheWriteTokens,
  webSearches: (usage.webSearches ?? 0) + toolSearches(messages),
});

// A price override as the SDK's `ModelPrice` (no key set to undefined).
function priceOf(prices: NonNullable<ModelDocument["prices"]>): ModelPrice {
  return {
    input: prices.input,
    output: prices.output,
    ...(prices.cacheRead !== undefined && { cacheRead: prices.cacheRead }),
    ...(prices.cacheWrite !== undefined && { cacheWrite: prices.cacheWrite }),
    ...(prices.webSearch !== undefined && { webSearch: prices.webSearch }),
  };
}

// What a call cost, in USD: Claude by its price table (the model's own prices
// override it), null with one log when the model is in neither; Ollama is free.
export function costFor(
  model: Pick<ModelDocument, "provider" | "providerModel" | "prices">,
  usage: Usage,
  warn: (message: string) => void,
): number | null {
  if (model.provider === "ollama") return costOfUsage(usage, FREE_PRICE);
  const prices =
    model.prices === null
      ? undefined
      : { [model.providerModel]: priceOf(model.prices) };
  const cost = costOf(usage, model.providerModel, {
    ...(prices && { prices }),
  });
  if (cost === undefined) warn(`no price for model ${model.providerModel}`);
  return cost ?? null;
}

// Where the model's context starts: after the deepest message of the path
// that carries a summary (that summary covers it and everything before).
export function contextOf(path: readonly MessageDocument[]) {
  const at = path.findLastIndex((message) => message.contextSummary !== null);
  const summary = at === -1 ? null : path[at]?.contextSummary;
  return { summary: summary ?? null, start: at + 1 };
}

const cursorOf = (id: string) => Buffer.from(`m:${id}`).toString("base64url");
const idOf = (cursor: string) => {
  const text = Buffer.from(cursor, "base64url").toString();
  return text.startsWith("m:") ? text.slice(2) : undefined;
};

// A page of a branch, newest first: `after` is the cursor of the last message
// of the previous page. Undefined when the cursor names no message of the
// branch.
export function pageOfPath(
  newestFirst: readonly MessageDocument[],
  first: number,
  after: string | null | undefined,
) {
  let from = 0;
  if (after !== null && after !== undefined) {
    const id = idOf(after);
    const at = newestFirst.findIndex((message) => String(message._id) === id);
    if (at === -1) return undefined;
    from = at + 1;
  }
  const items = newestFirst.slice(from, from + first);
  const last = items.at(-1);
  const more = from + first < newestFirst.length;
  return {
    items,
    nextCursor: more && last ? cursorOf(String(last._id)) : null,
  };
}

// Whether a refusal says the persona is not readable (not found).
export const isPersonaMissing = (error: unknown) =>
  (error as GraphQLError | undefined)?.extensions?.["code"] ===
  "personas.errors.not-found";

// A conversation's scenario as stored: trimmed, null when blank or left out
// (null follows the persona's own scenario).
export const sceneOf = (text: string | null | undefined) => {
  const scene = text?.trim() ?? "";
  return scene === "" ? null : scene;
};

// A conversation's scenario as stored (see `sceneOf`), refused with
// `minor-content` when it pairs sexual content with a minor: the legal floor
// holds at write time for the conversation's own scenario too.
export const screenedScene = (text: string | null | undefined) => {
  const scene = sceneOf(text);
  if (anySexualMinorContent([scene])) throw minorContent();
  return scene;
};

// A companion's active thread is never deleted (reset it instead), judged on
// the persona's current type: once the persona is no longer a companion (or is
// gone, or unreadable) the thread is an ordinary one and may go.
export const requireDeletable = async (
  conversation: { companion: "active" | "retired" | null },
  personaOf: () => Promise<{ type: string; deletedAt?: Date | null } | null>,
) => {
  if (conversation.companion !== "active") return;
  const persona = await personaOf();
  // A deleted companion leaves its thread behind: the member may then delete it.
  if (persona?.type === "companion" && !persona.deletedAt)
    throw companionThread();
};

// One line on why a run failed, for the server log: the error's class, code,
// and what the provider said (HTTP status, kind, request id, message cut to
// 300 characters). Only these fields are read, so no header or key is ever
// written.
export function runErrorLine(error: unknown): string {
  if (!(error instanceof Object)) return String(error).slice(0, 300);
  const e = error as Record<string, unknown>;
  const name = error instanceof Error ? error.name : "error";
  const fields = (["code", "status", "kind", "requestId"] as const)
    .filter((key) => e[key] !== undefined)
    .map((key) => `${key}=${String(e[key])}`);
  const text = e["message"];
  const message = typeof text === "string" ? text.slice(0, 300) : "";
  return [name, ...fields, message].filter((part) => part !== "").join(" ");
}
