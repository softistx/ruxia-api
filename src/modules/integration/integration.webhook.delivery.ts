import { isIP } from "node:net";
import type { PurposeSealer } from "@softistx/janus";
import type { AppMongo } from "../../config/db";
import { isBlockedAddress } from "../../shared/addresses";
import type { IntegrationWebhookDeliveryDocument } from "./integration.webhook.model";
import {
  hostOf,
  isDevLocal,
  outcomeOf,
  signWebhook,
  WEBHOOK_TIMEOUT_MS,
  webhookUrlOf,
} from "./integration.webhook.rules";

// The one thing the delivery asks of the network: a POST and the answer's
// status (a redirect is an answer, never followed).
export type WebhookFetch = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{ status: number }>;

type Ports = {
  mongo: Pick<AppMongo, "db">;
  sealer: PurposeSealer;
  fetch: WebhookFetch;
  // Every address of a host (the DNS), as text.
  resolve: (host: string) => Promise<readonly string[]>;
  now: () => Date;
  // Whether plain http to a local host is allowed (never in production).
  dev: boolean;
};

export type Attempt = { number: number; of: number };

// One attempt at one delivery: the signed POST. A refusal or a timeout throws,
// so that the queue tries again with its backoff; success, a 410 (the webhook
// is turned off) and a delivery that no longer applies return. Neither the
// secret nor the body is ever logged or put in an error.
export class WebhookDelivery {
  constructor(private readonly ports: Ports) {}

  async deliver(deliveryId: string, attempt: Attempt, signal: AbortSignal) {
    const { db } = this.ports.mongo;
    const delivery = await db.integrationWebhookDeliveries.findById(deliveryId);
    if (!delivery || ["delivered", "gone"].includes(delivery.status)) return;
    const app = await db.integrationApps.findById(delivery.appId);
    const url = app?.webhookUrl
      ? webhookUrlOf(app.webhookUrl, this.ports.dev)
      : null;
    const sealed = app?.webhookSecret ?? null;
    const secret =
      app && sealed !== null
        ? this.ports.sealer.unseal(String(app._id), sealed)
        : null;
    if (!app || !url || secret === null || app.webhookDisabledAt) {
      await this.record(delivery, "failed", attempt, null);
      return;
    }
    if (!(await this.reachable(url))) {
      await this.record(delivery, "failed", attempt, null);
      return;
    }
    const status = await this.post(url, secret, delivery, signal);
    const outcome = outcomeOf(status);
    if (outcome === "delivered") {
      await this.record(delivery, "delivered", attempt, status);
    } else if (outcome === "gone") {
      await this.record(delivery, "gone", attempt, status);
      await db.integrationApps.raw.updateOne(
        { _id: app._id },
        { $set: { webhookDisabledAt: this.ports.now() } },
      );
    } else {
      const last = attempt.number >= attempt.of;
      await this.record(
        delivery,
        last ? "failed" : "retrying",
        attempt,
        status,
      );
      throw new Error(`webhook answered ${status ?? "nothing"}`);
    }
  }

  // Whether the host resolves to public addresses only (the check that
  // follows the DNS, against a name that points inside); a local host in
  // development is exempt.
  private async reachable(url: string): Promise<boolean> {
    const parsed = new URL(url);
    if (isDevLocal(parsed, this.ports.dev)) return true;
    const host = hostOf(parsed);
    if (isIP(host) !== 0) return !isBlockedAddress(host);
    try {
      const addresses = await this.ports.resolve(host);
      return addresses.length > 0 && !addresses.some(isBlockedAddress);
    } catch {
      return false;
    }
  }

  // The answer's status, or null when there was none (a timeout, a refused
  // connection).
  private async post(
    url: string,
    secret: string,
    delivery: IntegrationWebhookDeliveryDocument,
    signal: AbortSignal,
  ): Promise<number | null> {
    const timestamp = String(Math.floor(this.ports.now().getTime() / 1000));
    try {
      const answer = await this.ports.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ruxia-event": delivery.type,
          "x-ruxia-delivery": delivery.eventId,
          "x-ruxia-timestamp": timestamp,
          "x-ruxia-signature": signWebhook(secret, timestamp, delivery.body),
        },
        body: delivery.body,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        ]),
      });
      return answer.status;
    } catch {
      return null;
    }
  }

  private async record(
    delivery: IntegrationWebhookDeliveryDocument,
    status: IntegrationWebhookDeliveryDocument["status"],
    attempt: Attempt,
    code: number | null,
  ) {
    const now = this.ports.now();
    await this.ports.mongo.db.integrationWebhookDeliveries.raw.updateOne(
      { _id: delivery._id },
      {
        $set: {
          status,
          attempts: attempt.number,
          lastStatus: code,
          lastAttemptAt: now,
          deliveredAt: status === "delivered" ? now : null,
          updatedAt: now,
        },
      },
    );
  }
}
