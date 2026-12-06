import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

export const directMessageKinds = ["TEXT", "VOICE"] as const;
export type DirectMessageKind = (typeof directMessageKinds)[number];

// A message of a direct conversation. `body` and `transcript` are sealed at
// rest (`directSealer`, the message `_id` as context); a deleted message keeps
// its row with both cleared. A voice message holds the key of its clip (a
// `voice-clips` file adopted by the conversation).
export const directMessages = defineCollection({
  name: "directMessages",
  schema: z.object({
    _id: id(),
    conversationId: z.string().min(3).max(80),
    senderId: accountId,
    kind: z.enum(directMessageKinds),
    body: z.string().default(""),
    replyToId: z.string().nullable().default(null),
    reactions: z
      .array(z.object({ memberId: accountId, emoji: z.string().max(16) }))
      .default([]),
    editedAt: z.date().nullable().default(null),
    deletedAt: z.date().nullable().default(null),
    pinned: z.boolean().default(false),
    voiceKey: z.uuid().nullable().default(null),
    voiceSeconds: z.number().int().min(0).nullable().default(null),
    transcript: z.string().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { conversationId: 1, _id: -1 },
      name: "direct_messages_conversation",
    },
  ],
});

export type DirectMessageDocument = ReadDocumentOf<typeof directMessages>;
