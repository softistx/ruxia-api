// Ephemeral messages: a timer per conversation, and view-once messages. Pure
// rules; the services apply them and the sweep deletes what expired.

export const ephemeralTimers = ["OFF", "DAY", "WEEK"] as const;
export type EphemeralTimer = (typeof ephemeralTimers)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

// How long a message lives under each timer; null for no timer.
export const timerMs: Record<EphemeralTimer, number | null> = {
  OFF: null,
  DAY: DAY_MS,
  WEEK: 7 * DAY_MS,
};

// A view-once message never outlives a week, whatever the timer (Assumed, not
// answered: the owner gave no limit).
export const VIEW_ONCE_MAX_MS = 7 * DAY_MS;

// How long a recipient may still play a view-once voice clip after opening it,
// beyond the clip's own length.
export const VIEW_ONCE_GRACE_MS = 60 * 1000;

// When a message sent now expires: the timer's delay, a view-once one at most a
// week; null when it lives on.
export function expiryOf(
  timer: EphemeralTimer,
  viewOnce: boolean,
  now: Date,
): Date | null {
  const delay = timerMs[timer];
  const ms = viewOnce
    ? Math.min(delay ?? VIEW_ONCE_MAX_MS, VIEW_ONCE_MAX_MS)
    : delay;
  return ms === null ? null : new Date(now.getTime() + ms);
}

type Ephemeral = { expiresAt: Date | null; viewOnce: boolean };

// Whether the message is ephemeral: the AI helpers, the search, the memories
// and the exports leave it out.
export const isEphemeral = (message: Ephemeral) =>
  message.expiresAt !== null || message.viewOnce;

// Whether the message has not expired yet (a late sweep never shows it).
export const isLive = (message: Pick<Ephemeral, "expiresAt">, now: Date) =>
  message.expiresAt === null || message.expiresAt.getTime() > now.getTime();

// The Mongo filter of the messages that have not expired.
export const liveFilter = (now: Date) => ({
  $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
});

// A view-once message hides its content from everyone but its sender.
export const concealed = (
  message: Pick<Ephemeral, "viewOnce"> & { senderId: string },
  viewerId: string,
) => message.viewOnce && message.senderId !== viewerId;

// Whether `memberId` may still read the content of a view-once message they did
// not write: only through the open that records their view.
export const hasOpened = (
  message: { views: readonly { memberId: string }[] },
  memberId: string,
) => message.views.some((v) => v.memberId === memberId);

// Whether a recipient may still stream the clip of a view-once voice message:
// shortly after opening it, for the clip's length.
export function mayPlayOnce(
  message: {
    views: readonly { memberId: string; at: Date }[];
    voiceSeconds: number | null;
  },
  memberId: string,
  now: Date,
) {
  const view = message.views.find((v) => v.memberId === memberId);
  if (!view) return false;
  const until =
    view.at.getTime() + (message.voiceSeconds ?? 0) * 1000 + VIEW_ONCE_GRACE_MS;
  return now.getTime() <= until;
}
