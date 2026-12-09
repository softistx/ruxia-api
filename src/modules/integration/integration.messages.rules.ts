import { participantKey } from "./integration.calls.rules";
import type {
  IntegrationConversationDocument,
  IntegrationConversationParticipant,
} from "./integration.messages.model";

// The integration conversations' rules: pure, no I/O; the clock is given.

export const MIN_CONVERSATION_PARTICIPANTS = 2;
export const MAX_CONVERSATION_PARTICIPANTS = 50;
export const MAX_TEXT_LENGTH = 4000;
// A deleted conversation, and the messages of it, stay this long before the
// purge removes them for good.
export const PURGE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export type ParticipantInput = {
  iss: string;
  sub: string;
  displayName: string;
  role: string;
};

// A participant as stored, or null when the name or the role is blank.
export function storedParticipant(
  input: ParticipantInput,
): IntegrationConversationParticipant | null {
  const displayName = input.displayName.trim();
  const role = input.role.trim();
  if (displayName === "" || role === "") return null;
  return {
    key: participantKey(input.iss, input.sub),
    iss: input.iss,
    sub: input.sub,
    displayName,
    role,
    readSeq: 0,
    readAt: null,
  };
}

// The participants as stored, or null when they are not 2 to 50 distinct
// people with a name and a role.
export function normalConversationParticipants(
  input: readonly ParticipantInput[],
): IntegrationConversationParticipant[] | null {
  if (
    input.length < MIN_CONVERSATION_PARTICIPANTS ||
    input.length > MAX_CONVERSATION_PARTICIPANTS
  ) {
    return null;
  }
  const stored = input.map(storedParticipant);
  const kept = stored.filter((p) => p !== null);
  if (kept.length !== stored.length) return null;
  return new Set(kept.map((p) => p.key)).size === kept.length ? kept : null;
}

// The message text trimmed, or null when nothing is left of it.
export const cleanText = (text: string) => {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
};

export const participantOf = (
  conversation: Pick<IntegrationConversationDocument, "participants">,
  key: string,
) => conversation.participants.find((p) => p.key === key);

// When a conversation of an app that keeps messages for `days` days is due:
// nothing was said (or made) since this date.
export const retentionCutoff = (now: Date, days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

// Before this date a deleted conversation is purged for good.
export const purgeCutoff = (now: Date) =>
  new Date(now.getTime() - PURGE_GRACE_MS);
