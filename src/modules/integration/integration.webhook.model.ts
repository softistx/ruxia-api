import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";

export const webhookEventTypes = [
  "ping",
  "message.posted",
  "call.joined",
  "call.left",
  "call.ended",
] as const;
export type WebhookEventType = (typeof webhookEventTypes)[number];

export const webhookDeliveryStatuses = [
  "pending",
  "retrying",
  "delivered",
  "failed",
  "gone",
] as const;
export type WebhookDeliveryStatus = (typeof webhookDeliveryStatuses)[number];

// One event to one app's webhook, and what became of it. `body` is the JSON
// that is signed and sent, kept so that every attempt sends the same bytes: it
// holds ids and metadata only, never a message text. Only the last 100 per
// app are kept.
export const integrationWebhookDeliveries = defineCollection({
  name: "integrationWebhookDeliveries",
  schema: z.object({
    _id: id(),
    appId: z.string().min(1),
    eventId: z.string().min(1),
    type: z.enum(webhookEventTypes),
    body: z.string(),
    status: z.enum(webhookDeliveryStatuses).default("pending"),
    attempts: z.number().int().min(0).default(0),
    // The last answer's status code; null before one or after a timeout.
    lastStatus: z.number().int().nullable().default(null),
    lastAttemptAt: z.date().nullable().default(null),
    deliveredAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { appId: 1, createdAt: -1 },
      name: "integration_webhook_deliveries_app",
    },
  ],
});

export type IntegrationWebhookDeliveryDocument = ReadDocumentOf<
  typeof integrationWebhookDeliveries
>;
