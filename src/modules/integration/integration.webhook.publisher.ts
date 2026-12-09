import type { AppMongo } from "../../config/db";
import type { WebhookEventType } from "./integration.webhook.model";
import {
  WEBHOOK_HISTORY,
  type WebhookData,
  webhookBody,
} from "./integration.webhook.rules";

export type WebhookEventInput = {
  appId: string;
  type: WebhookEventType;
  namespace: string | null;
  data: WebhookData;
};

// What the services tell once something happened: they never wait for the
// delivery and never see its failures.
export interface WebhookEvents {
  // The delivery's id, or null when the app has no active webhook.
  publish(event: WebhookEventInput): Promise<string | null>;
}

// The queue the deliveries go on: one job per delivery, an id only.
export interface WebhookQueue {
  enqueue(deliveryId: string): Promise<void>;
}

type Ports = {
  mongo: Pick<AppMongo, "db">;
  queue: WebhookQueue;
  now: () => Date;
  log: (message: string) => void;
};

// Records an event as a delivery of the app and puts it on the queue. Called
// once the change is written. It never throws: a webhook that cannot be
// queued is logged (no content) and the request that caused it goes on.
export class WebhookPublisher implements WebhookEvents {
  constructor(private readonly ports: Ports) {}

  async publish(event: WebhookEventInput): Promise<string | null> {
    try {
      const { db } = this.ports.mongo;
      const app = await db.integrationApps.findById(event.appId);
      if (!app?.webhookUrl || !app.webhookSecret) return null;
      if (app.status !== "active" || app.webhookDisabledAt) return null;
      const raw = db.integrationWebhookDeliveries.raw;
      const eventId = crypto.randomUUID();
      const delivery = await db.integrationWebhookDeliveries.create({
        appId: event.appId,
        eventId,
        type: event.type,
        body: webhookBody({
          id: eventId,
          type: event.type,
          appId: event.appId,
          namespace: event.namespace,
          createdAt: this.ports.now(),
          data: event.data,
        }),
        status: "pending",
        attempts: 0,
        lastStatus: null,
        lastAttemptAt: null,
        deliveredAt: null,
      });
      try {
        await this.ports.queue.enqueue(String(delivery._id));
      } catch (error) {
        await raw.updateOne(
          { _id: delivery._id },
          { $set: { status: "failed" } },
        );
        throw error;
      }
      await this.trim(event.appId);
      return String(delivery._id);
    } catch (error) {
      this.ports.log(
        `webhook ${event.type} not queued: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      return null;
    }
  }

  // Keeps the last WEBHOOK_HISTORY deliveries of the app.
  private async trim(appId: string) {
    const { raw } = this.ports.mongo.db.integrationWebhookDeliveries;
    const old = await raw
      .find({ appId })
      .sort({ createdAt: -1, _id: -1 })
      .skip(WEBHOOK_HISTORY)
      .project({ _id: 1 })
      .toArray();
    if (old.length === 0) return;
    await raw.deleteMany({ _id: { $in: old.map((d) => d["_id"]) } });
  }
}
