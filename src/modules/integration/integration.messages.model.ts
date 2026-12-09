import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";

export const integrationConversationStates = ["OPEN", "CLOSED"] as const;
export type IntegrationConversationState =
  (typeof integrationConversationStates)[number];

export const integrationConversationParticipant = z.object({
  // The participant id derived from (iss, sub): never sent by a client.
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  displayName: z.string().min(1).max(80),
  // The consumer's own word for their part (a patient, a nurse…).
  role: z.string().min(1).max(40),
  // The `seq` of the last message they read; 0 before any.
  readSeq: z.number().int().min(0).default(0),
  readAt: z.date().nullable().default(null),
});
export type IntegrationConversationParticipant = z.infer<
  typeof integrationConversationParticipant
>;

// A conversation between users of a consumer app, kept in ruxia while the
// consumer shows it in its own screens. `(appId, namespace, ref, deletedAt)`
// is unique: the consumer's reference makes the creation idempotent, and a
// deleted conversation (its `deletedAt` set) leaves the reference free again.
export const integrationConversations = defineCollection({
  name: "integrationConversations",
  schema: z.object({
    _id: id(),
    appId: z.string().min(1),
    namespace: z.string().min(1).max(64),
    ref: z.string().min(1).max(200),
    state: z.enum(integrationConversationStates).default("OPEN"),
    participants: z.array(integrationConversationParticipant).min(1).max(50),
    // The `seq` of the last message: each message takes the next one.
    lastSeq: z.number().int().min(0).default(0),
    lastMessageAt: z.date().nullable().default(null),
    // The last message, or the creation: what the retention counts from.
    activeAt: z.date(),
    closedAt: z.date().nullable().default(null),
    // Soft delete: the conversation and its messages are gone for the app at
    // once and removed for good by the purge once the grace has passed.
    deletedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { appId: 1, namespace: 1, ref: 1, deletedAt: 1 },
      name: "integration_conversations_ref",
      unique: true,
    },
    {
      key: { appId: 1, namespace: 1, "participants.key": 1, createdAt: -1 },
      name: "integration_conversations_list",
    },
    {
      key: { appId: 1, deletedAt: 1, activeAt: 1 },
      name: "integration_conversations_retention",
    },
    {
      key: { deletedAt: 1 },
      name: "integration_conversations_deleted",
      partialFilterExpression: { deletedAt: { $type: "date" } },
    },
  ],
});

export const integrationMessageSender = z.object({
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  displayName: z.string().min(1).max(80),
});
export type IntegrationMessageSender = z.infer<typeof integrationMessageSender>;

// A message of a conversation, in time order by `seq` (1, 2, 3… per
// conversation). The sender is kept as it was when they wrote, so the message
// reads the same after they leave. `(conversationId, sender.key, clientId)` is
// unique: the sender's retry with the same `clientId` is the same message.
export const integrationMessages = defineCollection({
  name: "integrationMessages",
  schema: z.object({
    _id: id(),
    appId: z.string().min(1),
    conversationId: z.string().min(1),
    seq: z.number().int().min(1),
    sender: integrationMessageSender,
    text: z.string().min(1).max(4000),
    clientId: z.string().min(1).max(100),
    deletedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { conversationId: 1, "sender.key": 1, clientId: 1 },
      name: "integration_messages_client_id",
      unique: true,
    },
    {
      key: { conversationId: 1, seq: 1 },
      name: "integration_messages_thread",
    },
    { key: { deletedAt: 1 }, name: "integration_messages_deleted" },
  ],
});

export type IntegrationConversationDocument = ReadDocumentOf<
  typeof integrationConversations
>;
export type IntegrationMessageDocument = ReadDocumentOf<
  typeof integrationMessages
>;
