import type { IntegrationCallSession } from "./integration.calls.model";

// The room of an integration call is `i-<appId>-<callId>` (`roomOf`). An app
// id is any text (hyphens included) and a call id is 24 hex characters; any
// other room (a member call, a voice session) is not ours and is ignored.
const ROOM = /^i-(.+)-([0-9a-f]{24})$/;

export function parseRoom(room: string) {
  const match = ROOM.exec(room);
  return match
    ? { appId: match[1] as string, callId: match[2] as string }
    : null;
}

// Whether a session is open: opened, not closed.
const isOpen = (s: Pick<IntegrationCallSession, "openedAt" | "closedAt">) =>
  s.openedAt !== null && s.closedAt === null;

// Connected now: at least one session is open.
export const isConnected = (sessions: readonly IntegrationCallSession[]) =>
  sessions.some(isOpen);

// Seconds spent connected: every closed session counts its length, every open
// one counts up to `now` (reconnections add up; overlapping sessions of one
// person count each). A session whose opening was not seen counts nothing.
export function connectedSeconds(
  sessions: readonly IntegrationCallSession[],
  now: Date,
) {
  let ms = 0;
  for (const s of sessions) {
    if (s.openedAt === null) continue;
    const end = s.closedAt ?? now;
    ms += Math.max(0, end.getTime() - s.openedAt.getTime());
  }
  return Math.floor(ms / 1000);
}

// The open session of a person, if any (the one a removal ends).
export const openSession = (sessions: readonly IntegrationCallSession[]) =>
  sessions.find(isOpen) ?? null;
