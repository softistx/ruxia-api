import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

// A member's privacy choices for presence, typing and read receipts (all on
// until changed), a ghost mode that turns the three off until `ghostUntil`
// (null with `ghost` true: until turned off), and when they were last seen.
// `_id` is the member's id.
export const presenceSettings = defineCollection({
  name: "presenceSettings",
  schema: z.object({
    _id: accountId,
    showPresence: z.boolean().default(true),
    showTyping: z.boolean().default(true),
    showReceipts: z.boolean().default(true),
    ghost: z.boolean().default(false),
    ghostUntil: z.date().nullable().default(null),
    lastSeenAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
});

export type PresenceSettingsDocument = ReadDocumentOf<typeof presenceSettings>;
