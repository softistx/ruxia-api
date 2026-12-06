// The direct messages' rules: pure, no I/O.

// The emoji a member may react with.
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
export const BODY_MAX = 4000;
export const MESSAGES_PAGE = 30;
export const PINS_MAX = 20;
// A member counts as online when seen within this delay (ms); an open event
// stream refreshes it every `PRESENCE_TOUCH_MS`.
export const ONLINE_WINDOW_MS = 75_000;
export const PRESENCE_TOUCH_MS = 30_000;
// The friends told of a presence change at most.
export const PRESENCE_FANOUT = 200;
// A ghost mode lasts one hour, or until turned off.
export const GHOST_HOUR_MS = 3_600_000;
// The voice message's longest length (seconds).
export const VOICE_MAX_SECONDS = 300;

export const isReaction = (emoji: string) =>
  (REACTIONS as readonly string[]).includes(emoji);

export type Visibility = {
  showPresence: boolean;
  showTyping: boolean;
  showReceipts: boolean;
  ghost: boolean;
  ghostUntil: Date | null;
};

export const defaultVisibility: Visibility = {
  showPresence: true,
  showTyping: true,
  showReceipts: true,
  ghost: false,
  ghostUntil: null,
};

export const ghostActive = (v: Visibility, now: Date) =>
  v.ghost && (v.ghostUntil === null || v.ghostUntil.getTime() > now.getTime());

// What a member really shows: a ghost shows nothing.
export function effective(v: Visibility, now: Date) {
  const hidden = ghostActive(v, now);
  return {
    presence: !hidden && v.showPresence,
    typing: !hidden && v.showTyping,
    receipts: !hidden && v.showReceipts,
  };
}

// Reciprocal: the viewer sees the other's signal only when both show it.
export function seen(
  viewer: Visibility,
  other: Visibility,
  now: Date,
  kind: "presence" | "typing" | "receipts",
) {
  return effective(viewer, now)[kind] && effective(other, now)[kind];
}

export const isOnline = (lastSeenAt: Date | null, now: Date) =>
  lastSeenAt !== null &&
  now.getTime() - lastSeenAt.getTime() < ONLINE_WINDOW_MS;
