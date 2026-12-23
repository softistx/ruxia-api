import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { transcriptCallTypes } from "../../calls/calls.transcripts.model";

export const directMessageKinds = [
  "TEXT",
  "VOICE",
  "POLL",
  "CALL_SUMMARY",
] as const;
export type DirectMessageKind = (typeof directMessageKinds)[number];

// A message of a direct conversation (a `POLL` one holds its question; the poll
// itself is the `polls` row of the same id; a `CALL_SUMMARY` one is posted by
// the system when a transcribed call ends: `body` is the AI summary, empty when
// there is none, and `call` says which call's `callTranscripts` it goes with). `body` and `transcript` are sealed at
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
    // A group's messages (the same collection, `conversationId` is the group's
    // id): the root a thread reply answers in thread, how many replies a root
    // has, the ids (members, personas) the text names, and the invited persona
    // that wrote it (`senderId` is then the member who invited it).
    threadRootId: z.string().nullable().default(null),
    threadReplies: z.number().int().min(0).default(0),
    mentions: z.array(z.string().max(40)).default([]),
    personaId: z.string().max(40).nullable().default(null),
    // The name of the call's assistant that wrote it: it may be its inviter's
    // own persona, which the others cannot read, and it leaves with the call.
    personaName: z.string().nullable().default(null),
    // An ephemeral message is deleted for good at `expiresAt` (the
    // conversation's timer when it was sent, at most a week for a view-once
    // one) and is kept out of the AI helpers, the search and the memories.
    expiresAt: z.date().nullable().default(null),
    // A view-once message shows its content once to each recipient (`views`
    // says who opened it, and when); the sender always sees their own.
    viewOnce: z.boolean().default(false),
    views: z.array(z.object({ memberId: accountId, at: z.date() })).default([]),
    call: z
      .object({
        callId: z.string(),
        callType: z.enum(transcriptCallTypes),
        startedAt: z.date(),
        endedAt: z.date(),
      })
      .nullable()
      .default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { conversationId: 1, _id: -1 },
      name: "direct_messages_conversation",
    },
    {
      key: { conversationId: 1, threadRootId: 1, _id: -1 },
      name: "direct_messages_thread",
    },
    { key: { expiresAt: 1 }, name: "direct_messages_expiry" },
    // One summary per call.
    {
      key: { "call.callId": 1 },
      name: "direct_messages_call",
      unique: true,
      partialFilterExpression: { "call.callId": { $type: "string" } },
    },
  ],
});

export type DirectMessageDocument = ReadDocumentOf<typeof directMessages>;
