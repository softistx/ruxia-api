import type { CallKind } from "./calls.model";
import type { CallRoomDocument } from "./calls.rooms.model";
import { CALL_MAX_KBPS, CALL_SECONDS } from "./calls.rules";

// The group call rules: pure, no I/O; the clock is given.

// The most people in a room at once.
export const ROOM_MAX = 8;
// A participant not heard from this long has left (the client pings).
export const STALE_SECONDS = 90;
// What one participant of a video room sends at most (kbit/s): each of the
// others downloads it, so it sits well under a 1:1 call's cap.
export const ROOM_VIDEO_KBPS = 1000;

export const roomKbps = (kind: CallKind) =>
  kind === "VIDEO" ? ROOM_VIDEO_KBPS : CALL_MAX_KBPS;

// The members of a room who were not heard from in time.
export const staleOf = (
  room: Pick<CallRoomDocument, "present" | "seen" | "createdAt">,
  now: Date,
) =>
  room.present.filter(
    (memberId) =>
      now.getTime() - (room.seen[memberId] ?? room.createdAt).getTime() >=
      STALE_SECONDS * 1000,
  );

// Whether a room ran the relay's longest session.
export const roomExpired = (createdAt: Date, now: Date) =>
  now.getTime() - createdAt.getTime() >= CALL_SECONDS * 1000;

// When a room's relay session ends at the latest.
export const roomEndsAt = (createdAt: Date) =>
  new Date(createdAt.getTime() + CALL_SECONDS * 1000);

// Whether `me` may moderate (an admin of the group, or a moderator of the
// Cercle, which reads as one).
export const moderates = (role: string | null) => role === "ADMIN";

// Whether `target` may be muted or removed by `me`: never oneself, never the
// Cercle's owner.
export const mayTarget = (me: string, target: string, ownerId: string | null) =>
  target !== me && target !== ownerId;

// How long a room lasted, in whole seconds; null while it is open.
export const roomDurationOf = (
  room: Pick<CallRoomDocument, "createdAt" | "endedAt">,
): number | null =>
  room.endedAt === null
    ? null
    : Math.max(
        0,
        Math.floor((room.endedAt.getTime() - room.createdAt.getTime()) / 1000),
      );
