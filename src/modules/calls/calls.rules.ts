import { participantOf } from "../voice/voice.rules";
import type { CallDocument, CallState } from "./calls.model";

// The call rules: pure, no I/O; the clock is given.

// A call rings this long, then nobody answered.
export const RING_SECONDS = 30;
// The relay's cap on a session, from the call's start.
export const CALL_SECONDS = 2 * 60 * 60;
// The most a party sends, all tracks together (kbit/s). The relay's own cap
// (`WAVIX_RELAY_MAX_KBPS`) sits above it.
export const CALL_MAX_KBPS = 2000;

// The relay room of a call.
export const roomOf = (callId: string) => `c-${callId}`;

export const isParty = (
  call: Pick<CallDocument, "callerId" | "calleeId">,
  me: string,
) => call.callerId === me || call.calleeId === me;

// The other party of a call the member is in.
export const peerIdOf = (
  call: Pick<CallDocument, "callerId" | "calleeId">,
  me: string,
) => (call.callerId === me ? call.calleeId : call.callerId);

// The relay participant ids of the two parties, as voice names them.
export const participantsOf = (
  call: Pick<CallDocument, "callerId" | "calleeId">,
  me: string,
) => ({
  user: participantOf(me),
  peerUser: participantOf(peerIdOf(call, me)),
});

// Whether a ringing call has rung long enough to be missed.
export const ringExpired = (createdAt: Date, now: Date) =>
  now.getTime() - createdAt.getTime() >= RING_SECONDS * 1000;

// A call that still takes a party (it blocks another one).
export const isLive = (state: CallState) =>
  state === "RINGING" || state === "ACTIVE";

// When a call's relay session ends at the latest.
export const callEndsAt = (
  call: Pick<CallDocument, "createdAt" | "answeredAt">,
) =>
  new Date((call.answeredAt ?? call.createdAt).getTime() + CALL_SECONDS * 1000);

// How long an answered call lasted, in whole seconds, from the answer to the
// end; null for a call never answered or still going.
export const durationOf = (
  call: Pick<CallDocument, "answeredAt" | "endedAt">,
): number | null =>
  call.answeredAt === null || call.endedAt === null
    ? null
    : Math.max(
        0,
        Math.floor((call.endedAt.getTime() - call.answeredAt.getTime()) / 1000),
      );
