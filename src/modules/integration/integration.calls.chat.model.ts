import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";

export const MAX_CHAT_TEXT = 2000;

// The sender as they were when they wrote, so the message reads the same after
// they leave the roster.
export const integrationCallMessageSender = z.object({
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  displayName: z.string().min(1).max(80),
});

// A message of a call's chat (`chat: true` on the call). Membership is the
// call's roster, read at send time, so nothing is kept in step with it. It is
// removed with nothing else: the chat stays readable after the call ends.
export const integrationCallMessages = defineCollection({
  name: "integrationCallMessages",
  schema: z.object({
    _id: id(),
    appId: z.string().min(1),
    callId: z.string().min(1),
    sender: integrationCallMessageSender,
    text: z.string().min(1).max(MAX_CHAT_TEXT),
    // Soft delete by a HOST: the message is gone for readers at once.
    deletedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { callId: 1, deletedAt: 1, createdAt: 1, _id: 1 },
      name: "integration_call_messages_thread",
    },
  ],
});

export type IntegrationCallMessageDocument = ReadDocumentOf<
  typeof integrationCallMessages
>;
