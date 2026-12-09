import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { recordingQueue } from "~/webhooks";
import { appMongo } from "../../config/db";
import { WebhookPublisher } from "./integration.webhook.publisher";
import { WEBHOOK_HISTORY } from "./integration.webhook.rules";

const clean = async () => {
  await appMongo.db.integrationApps.raw.deleteMany({ name: /^hook-pub-/ });
  await appMongo.db.integrationWebhookDeliveries.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

async function appWith(over: Record<string, unknown> = {}) {
  const app = await appMongo.db.integrationApps.create({
    name: `hook-pub-${crypto.randomUUID()}`,
    scopes: ["calls"],
    status: "active",
    messageRetentionDays: null,
    webhookUrl: "https://hooks.example/in",
    webhookSecret: "sealed",
    webhookDisabledAt: null,
    ...over,
  } as never);
  return String(app._id);
}

const event = (appId: string) => ({
  appId,
  type: "call.ended" as const,
  namespace: "clinic",
  data: { callId: "c1" },
});

function publisher() {
  const { queue, queued } = recordingQueue();
  const logs: string[] = [];
  return {
    queued,
    logs,
    publisher: new WebhookPublisher({
      mongo: appMongo,
      queue,
      now: () => new Date(),
      log: (m) => logs.push(m),
    }),
  };
}

describe("publishing an event", () => {
  test("it records the delivery and queues its id", async () => {
    const { publisher: p, queued } = publisher();
    const id = await p.publish(event(await appWith()));
    expect(queued).toEqual([id as string]);
    const stored = await appMongo.db.integrationWebhookDeliveries.findById(
      id as string,
    );
    expect(stored).toMatchObject({ status: "pending", type: "call.ended" });
    expect(JSON.parse(stored?.body as string)).toMatchObject({
      type: "call.ended",
      data: { callId: "c1" },
    });
  });

  test("an app with no address, a turned off or a disabled one is not told", async () => {
    const { publisher: p, queued } = publisher();
    for (const over of [
      { webhookUrl: null, webhookSecret: null },
      { webhookDisabledAt: new Date() },
      { status: "disabled" },
    ]) {
      expect(await p.publish(event(await appWith(over)))).toBeNull();
    }
    expect(queued).toEqual([]);
  });

  test("it keeps the last 100 deliveries of an app, and an unknown app is not told", async () => {
    const { publisher: p } = publisher();
    const appId = await appWith();
    for (let i = 0; i < WEBHOOK_HISTORY + 3; i++) await p.publish(event(appId));
    expect(
      await appMongo.db.integrationWebhookDeliveries.raw.countDocuments({
        appId,
      }),
    ).toBe(WEBHOOK_HISTORY);
    expect(await p.publish(event("not-an-id"))).toBeNull();
  });
});
