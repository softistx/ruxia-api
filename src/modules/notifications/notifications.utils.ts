import type { ChannelId, Recipient } from "@softistx/notify";

export type ChannelName = "IN_APP" | "PUSH" | "MAIL";

const TO_CHANNEL: Record<ChannelName, ChannelId> = {
  IN_APP: "inApp",
  PUSH: "push",
  MAIL: "mail",
};
const FROM_CHANNEL: Record<ChannelId, ChannelName> = {
  inApp: "IN_APP",
  push: "PUSH",
  mail: "MAIL",
};

export const channelOf = (name: ChannelName): ChannelId => TO_CHANNEL[name];
export const nameOfChannel = (id: ChannelId): ChannelName => FROM_CHANNEL[id];

// The member as the notices know them: the issuer and the Clavix `sub`.
export const recipientOf = (iss: string, memberId: string): Recipient => ({
  iss,
  sub: memberId,
});

// Notices read at most this many at a time, whatever the client asks.
export const NOTICES_PAGE_MAX = 50;
