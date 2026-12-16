import type {
  CallLiveEventInput,
  CallLiveEvents,
} from "./integration.calls.live";
import type { CallMedia } from "./integration.calls.model";

// The live events the call's changes publish, built from the change.
type Who = { iss: string; sub: string };

export const handLive = (
  who: Who,
  on: boolean,
  at: Date,
): CallLiveEventInput => ({
  type: "hand",
  ...who,
  on,
  at: at.toISOString(),
});

export const floorLive = (
  who: Who,
  on: boolean,
  media: readonly CallMedia[],
  at: Date,
): CallLiveEventInput => ({
  type: "floor",
  ...who,
  on,
  media: [...media],
  at: at.toISOString(),
});

export const muteLive = (
  who: Who,
  media: readonly CallMedia[],
  at: Date,
): CallLiveEventInput => ({
  type: "mute",
  ...who,
  media: [...media],
  at: at.toISOString(),
});

export const rosterLive = (
  who: Who,
  change: "added" | "removed",
  at: Date,
): CallLiveEventInput => ({
  type: "roster",
  ...who,
  change,
  at: at.toISOString(),
});

// A relay session opened (`on`) or ended (with its `reason`).
export const presenceLive = (
  who: Who,
  on: boolean,
  reason: "LEFT" | "DROPPED" | "CLOSED" | "REMOVED" | null,
  at: Date,
): CallLiveEventInput => ({
  type: "presence",
  ...who,
  on,
  reason,
  at: at.toISOString(),
});

// A line of the call's chat, as sent.
export const messageLive = (
  message: {
    id: string;
    sender: { iss: string; sub: string; displayName: string };
    text: string;
  },
  at: Date,
): CallLiveEventInput => ({
  type: "message",
  id: message.id,
  from: {
    iss: message.sender.iss,
    sub: message.sender.sub,
    displayName: message.sender.displayName,
  },
  text: message.text,
  at: at.toISOString(),
});

export const endedLive = (
  reason: "REQUESTED" | "EXPIRED",
  at: Date,
): CallLiveEventInput => ({ type: "ended", reason, at: at.toISOString() });

// Tells the open streams; a stream that cannot be told is no reason to fail
// the change that was made.
export async function tellLive(
  live: CallLiveEvents,
  callId: string,
  events: readonly CallLiveEventInput[],
  warn: (message: string) => void,
) {
  for (const event of events) {
    try {
      await live.publish(callId, event);
    } catch (error) {
      warn(
        `call live event not published: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
  }
}

// Whether the stream of the participant `key` ends with this event: the call is
// over, or they were taken off the roster.
export const closesStream = (
  event: {
    type: string;
    change: string | null;
    iss: string | null;
    sub: string | null;
  },
  key: string,
  keyOf: (iss: string, sub: string) => string,
) =>
  event.type === "ended" ||
  (event.type === "roster" &&
    event.change === "removed" &&
    event.iss !== null &&
    event.sub !== null &&
    keyOf(event.iss, event.sub) === key);
