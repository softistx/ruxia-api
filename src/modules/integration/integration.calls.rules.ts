import { createHash } from "node:crypto";
import type {
  IntegrationCallDocument,
  IntegrationCallParticipant,
} from "./integration.calls.model";

// The integration calls' rules: pure, no I/O; the clock is given.

// Between 2 and 8 people in a call.
export const MIN_PARTICIPANTS = 2;
export const MAX_PARTICIPANTS = 8;
// An open call nobody joined for this long ends itself (`EXPIRED`).
export const EXPIRE_AFTER_MS = 24 * 60 * 60 * 1000;
// The most a participant sends, all tracks together (kbit/s), as member calls.
export const INTEGRATION_CALL_MAX_KBPS = 2000;

// The relay room of a call: its own space, never met by the member calls
// (`c-<id>`) or the voice sessions (`conversation-<id>`).
export const roomOf = (appId: string, callId: string) => `i-${appId}-${callId}`;

// A participant's relay id, derived from who they are for the consumer
// (`iss`, `sub`): the same person is the same id in every call, a valid
// broadcast name, and nothing readable of their identity.
export const participantKey = (iss: string, sub: string) =>
  `p-${createHash("sha256").update(`${iss}\n${sub}`).digest("hex").slice(0, 24)}`;

// The participants as stored, or null when they are not 2 to 8 distinct people.
export function normalParticipants(
  input: readonly Pick<
    IntegrationCallParticipant,
    "iss" | "sub" | "displayName" | "role"
  >[],
): IntegrationCallParticipant[] | null {
  if (input.length < MIN_PARTICIPANTS || input.length > MAX_PARTICIPANTS) {
    return null;
  }
  const stored = input.map((p) => ({
    key: participantKey(p.iss, p.sub),
    iss: p.iss,
    sub: p.sub,
    displayName: p.displayName.trim(),
    role: p.role,
    firstJoinAt: null,
    lastJoinAt: null,
  }));
  if (stored.some((p) => p.displayName === "")) return null;
  return new Set(stored.map((p) => p.key)).size === stored.length
    ? stored
    : null;
}

// The other participants' relay ids.
export const othersOf = (
  call: Pick<IntegrationCallDocument, "participants">,
  key: string,
) => call.participants.filter((p) => p.key !== key).map((p) => p.key);

// How long a call lasted, in whole seconds, from the first join to the end;
// null when nobody joined or it is still open.
export const durationOf = (
  call: Pick<IntegrationCallDocument, "firstJoinAt" | "endedAt">,
): number | null =>
  call.firstJoinAt === null || call.endedAt === null
    ? null
    : Math.max(
        0,
        Math.floor(
          (call.endedAt.getTime() - call.firstJoinAt.getTime()) / 1000,
        ),
      );

// Whether an open call has seen no join (or creation) for a day.
export const expired = (activeAt: Date, now: Date) =>
  now.getTime() - activeAt.getTime() >= EXPIRE_AFTER_MS;
