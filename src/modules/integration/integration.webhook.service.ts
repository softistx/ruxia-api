import type { PurposeSealer } from "@softistx/janus";
import type { AppMongo } from "../../config/db";
import {
  appNotFound,
  invalidWebhookUrl,
  webhookNotConfigured,
} from "./integration.errors";
import type { WebhookEvents } from "./integration.webhook.publisher";
import {
  newWebhookSecret,
  WEBHOOK_HISTORY,
  webhookUrlOf,
} from "./integration.webhook.rules";

export const WEBHOOK_SECRET_PURPOSE = "ruxia/integration-webhook-secret";

type Ports = {
  mongo: Pick<AppMongo, "db">;
  sealer: PurposeSealer;
  events: WebhookEvents;
  // Whether plain http to a local host is allowed (never in production).
  dev: boolean;
  now: () => Date;
};

// The administrators' side of the webhooks: the address, the secret, a test
// ping, the history. The secret is sealed under the app's id and returned
// once, never read back. Delivering is `integration.webhook.delivery.ts`.
export class IntegrationWebhookService {
  constructor(private readonly ports: Ports) {}

  private get apps() {
    return this.ports.mongo.db.integrationApps;
  }

  private get deliveries() {
    return this.ports.mongo.db.integrationWebhookDeliveries;
  }

  private async appById(id: string) {
    const app = await this.apps.findById(id);
    if (!app) throw appNotFound();
    return app;
  }

  // Sets or removes the address. The secret is made with the first address
  // and answered then only; a later address keeps it.
  async set(id: string, rawUrl: string | null) {
    const app = await this.appById(id);
    const now = this.ports.now();
    if (rawUrl === null) {
      await this.apps.raw.updateOne(
        { _id: app._id },
        {
          $set: {
            webhookUrl: null,
            webhookSecret: null,
            webhookDisabledAt: null,
            updatedAt: now,
          },
        },
      );
      return { app: await this.appById(id), secret: null };
    }
    const url = webhookUrlOf(rawUrl, this.ports.dev);
    if (url === null) throw invalidWebhookUrl();
    const secret = app.webhookSecret === null ? newWebhookSecret() : null;
    await this.apps.raw.updateOne(
      { _id: app._id },
      {
        $set: {
          webhookUrl: url,
          webhookDisabledAt: null,
          updatedAt: now,
          ...(secret !== null && {
            webhookSecret: this.ports.sealer.seal(String(app._id), secret),
          }),
        },
      },
    );
    return { app: await this.appById(id), secret };
  }

  // A new secret; the old one is gone at once.
  async rotate(id: string) {
    const app = await this.appById(id);
    if (app.webhookUrl === null) throw webhookNotConfigured();
    const secret = newWebhookSecret();
    await this.apps.raw.updateOne(
      { _id: app._id },
      {
        $set: {
          webhookSecret: this.ports.sealer.seal(String(app._id), secret),
          updatedAt: this.ports.now(),
        },
      },
    );
    return { app: await this.appById(id), secret };
  }

  // Queues a `ping`; the delivery is answered as it stands (its outcome comes
  // from the worker).
  async test(appId: string) {
    const app = await this.appById(appId);
    const deliveryId = await this.ports.events.publish({
      appId: String(app._id),
      type: "ping",
      namespace: null,
      data: {},
    });
    const delivery =
      deliveryId === null ? null : await this.deliveries.findById(deliveryId);
    if (!delivery) throw webhookNotConfigured();
    return delivery;
  }

  // The newest deliveries of the app.
  async history(appId: string, first: number | null | undefined) {
    const app = await this.appById(appId);
    return this.deliveries.findMany({
      filter: { appId: String(app._id) },
      sort: { createdAt: -1, _id: -1 },
      limit: first ?? WEBHOOK_HISTORY,
    });
  }
}
