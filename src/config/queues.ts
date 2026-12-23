import {
  notifyDeliverQueue,
  notifyMailQueue,
  notifyPushQueue,
} from "@softistx/notify/redis";
import { defineQueue } from "@softistx/redis";
import { z } from "zod";
import {
  WEBHOOK_ATTEMPTS,
  WEBHOOK_BACKOFF,
} from "../modules/integration/integration.webhook.rules";

// The background queues, as @softistx/redis describes them: `defineRedis`
// wires every export of this file as `redis.queues.<export name>`
// (src/config/redis.ts), and without Redis `localQueues` runs the same
// definitions in this process (a development convenience: a job does not
// survive a restart).

// The indexing of a project document (src/modules/projects): read, chunked,
// embedded, stored. Three attempts, waiting 5 s then 10 s; a run is cut after
// 10 minutes. The payload is an id only, never content.
export const indexing = defineQueue({
  name: "indexing",
  schema: z.object({ documentId: z.string().min(1).max(64) }),
  attempts: 3,
  backoff: { base: "5s", max: "5m" },
  lease: "2m",
  timeout: "10m",
  keepCompleted: { age: "10m", count: 100 },
  keepFailed: "7d",
});

// The notices' delivery (@softistx/notify): planning, one Web Push per device,
// one mail per notice. Their definitions are the package's own.
export const notifyDeliver = notifyDeliverQueue;
export const notifyPush = notifyPushQueue;
export const notifyMail = notifyMailQueue;

// The signed webhooks to the consumer apps (src/modules/integration): one job
// per delivery, an id only (the body and the address are read when it runs,
// the secret never travels in a job). Six attempts, waiting 10 s and doubling;
// a run is cut after 10 s.
export const integrationWebhooks = defineQueue({
  name: "integration-webhooks",
  schema: z.object({ deliveryId: z.string().min(1).max(64) }),
  attempts: WEBHOOK_ATTEMPTS,
  backoff: WEBHOOK_BACKOFF,
  lease: "30s",
  timeout: "10s",
  keepCompleted: { age: "10m", count: 100 },
  keepFailed: "7d",
});

// The summary of a transcribed call that ended (src/modules/calls): one job per
// call, its id and kind only (the transcript is read when it runs).
export const callSummaries = defineQueue({
  name: "call-summaries",
  schema: z.object({
    callId: z.string().min(1).max(64),
    callType: z.enum(["CALL", "ROOM"]),
  }),
  attempts: 3,
  backoff: { base: "10s", max: "5m" },
  lease: "2m",
  timeout: "5m",
  keepCompleted: { age: "10m", count: 100 },
  keepFailed: "7d",
});
