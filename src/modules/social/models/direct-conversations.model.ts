import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { ephemeralTimers } from "../ephemeral.rules";

// A one-to-one conversation between two friends: `_id` is the two member ids in
// order (`pairKey`), so a pair has one. `reads` holds, per member, the instant
// up to which they read the thread. `lastMessageAt` orders the inbox.
export const directConversations = defineCollection({
  name: "directConversations",
  schema: z.object({
    _id: z.string().min(3).max(80),
    memberIds: z.array(accountId).length(2),
    lastMessageAt: z.date().nullable().default(null),
    lastMessageId: z.string().nullable().default(null),
    reads: z.record(z.string(), z.date()).default({}),
    // The members who muted the thread: no notice for its new messages.
    mutedBy: z.array(accountId).default([]),
    // The timer the next messages are given (see `ephemeral.rules.ts`).
    ephemeral: z.enum(ephemeralTimers).default("OFF"),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { memberIds: 1, lastMessageAt: -1 },
      name: "direct_conversations_member",
    },
  ],
});

export type DirectConversationDocument = ReadDocumentOf<
  typeof directConversations
>;
