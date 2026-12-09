import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isBlockedAddress } from "../../shared/addresses";
import type { WebhookEventType } from "./integration.webhook.model";

// Pure rules of the signed webhooks to the consumer apps: the address, the
// signature, the payload and what an answer means.

// Six attempts, waiting 10 s then doubling (20 s, 40 s, 80 s, 160 s); a run is
// cut after 10 s. The queue (`src/config/queues.ts`) applies them.
export const WEBHOOK_ATTEMPTS = 6;
export const WEBHOOK_BACKOFF = { base: "10s", max: "10m" } as const;
export const WEBHOOK_TIMEOUT_MS = 10_000;
// How many deliveries an app keeps in its history.
export const WEBHOOK_HISTORY = 100;
// How old a timestamp may be for a consumer to accept the call.
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The host of an address as text, without the brackets of an IPv6 literal.
export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

// A local host in development: the one place a private address is accepted.
export const isDevLocal = (url: URL, dev: boolean) =>
  dev && LOCAL_HOSTS.has(url.hostname);

// The address as stored, or null when it is not one a webhook may use: https
// only, and plain http on a local host only outside production (`dev`). No
// credentials in the address, at most 2000 characters, and no private,
// loopback, link-local or metadata IP literal (a name is checked after its DNS
// resolution, at each delivery).
export function webhookUrlOf(raw: string, dev: boolean): string | null {
  const text = raw.trim();
  if (text.length === 0 || text.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "") return null;
  if (isDevLocal(url, dev)) {
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  }
  const host = hostOf(url);
  if (url.protocol !== "https:" || isBlockedAddress(host)) return null;
  if (host === "localhost" || host.endsWith(".localhost")) return null;
  return url.toString();
}

// A new signing secret: 32 random bytes, base64url, behind a prefix.
export const newWebhookSecret = () =>
  `whsec_${randomBytes(32).toString("base64url")}`;

const hmac = (secret: string, timestamp: string, body: string) =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

// `X-Ruxia-Signature`: `v1=` and the hex HMAC-SHA256 of `<timestamp>.<body>`.
export const signWebhook = (secret: string, timestamp: string, body: string) =>
  `v1=${hmac(secret, timestamp, body)}`;

// What a consumer does on receipt: the signature matches (constant time) and
// the timestamp (seconds) is within five minutes of `nowMs`.
export function verifyWebhook(input: {
  secret: string;
  timestamp: string;
  body: string;
  signature: string;
  nowMs: number;
}): boolean {
  const seconds = Number(input.timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(input.nowMs / 1000 - seconds) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = Buffer.from(
    signWebhook(input.secret, input.timestamp, input.body),
  );
  const given = Buffer.from(input.signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type WebhookData = {
  // The ids and the consumer's own references; never a text.
  [key: string]: string | number | undefined;
};

// The signed body: ids and metadata only.
export const webhookBody = (event: {
  id: string;
  type: WebhookEventType;
  appId: string;
  namespace: string | null;
  createdAt: Date;
  data: WebhookData;
}) =>
  JSON.stringify({
    id: event.id,
    type: event.type,
    appId: event.appId,
    namespace: event.namespace,
    createdAt: event.createdAt.toISOString(),
    data: event.data,
  });

export type WebhookOutcome = "delivered" | "gone" | "retry";

// What an answer means: 2xx delivered, 410 the consumer is gone (the webhook
// is turned off), anything else (or no answer: `null`) is tried again.
export function outcomeOf(status: number | null): WebhookOutcome {
  if (status !== null && status >= 200 && status < 300) return "delivered";
  return status === 410 ? "gone" : "retry";
}
