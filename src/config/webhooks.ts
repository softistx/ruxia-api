import { lookup } from "node:dns/promises";
import { sealerFor } from "@softistx/janus";
import type { WebhookFetch } from "../modules/integration/integration.webhook.delivery";
import { WEBHOOK_SECRET_PURPOSE } from "../modules/integration/integration.webhook.service";
import { webhookQueue } from "../modules/integration/integration.webhook.worker";
import { env } from "./env";
import { serverQueues } from "./redis";

// The signed webhooks to the consumer apps: the signing secrets are sealed
// with the second factor's keys, under their own purpose.
export const serverWebhookSealer = sealerFor(
  env.TOTP_KEYS,
  WEBHOOK_SECRET_PURPOSE,
);

// Where a delivery waits: the `integrationWebhooks` queue.
export const serverWebhookQueue = webhookQueue(
  serverQueues.integrationWebhooks,
);

// Plain http to a local host is accepted outside production only.
export const serverWebhookDev = Bun.env.NODE_ENV !== "production";

// The real network; a redirect is an answer, never followed.
export const serverWebhookFetch: WebhookFetch = (url, init) =>
  fetch(url, { ...init, redirect: "manual" });

// Every address of a host, for the delivery's check after the DNS.
export const serverWebhookResolve = async (host: string): Promise<string[]> =>
  (await lookup(host, { all: true, verbatim: true })).map(
    (entry) => entry.address,
  );
