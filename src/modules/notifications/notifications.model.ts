import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

// When a member's mail digest last went out (the 24-hour digest of the notices
// they left unread): `_id` is the member's id. A notice older than this is
// counted once, never again. The notices themselves are @softistx/notify-mongo's
// collections (`notifyNotices`, `notifyPreferences`, `notifyPushSubscriptions`).
export const notifyDigests = defineCollection({
  name: "notifyDigests",
  schema: z.object({
    _id: accountId,
    lastSentAt: z.date(),
  }),
  timestamps: true,
  actors,
});

export type NotifyDigestDocument = ReadDocumentOf<typeof notifyDigests>;
