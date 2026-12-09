import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { appMongo } from "../../config/db";
import { serverWebhookSealer } from "../../config/webhooks";
import { WebhookDelivery } from "./integration.webhook.delivery";

const clean = async () => {
  await appMongo.db.integrationApps.raw.deleteMany({ name: /^hook-del-/ });
  await appMongo.db.integrationWebhookDeliveries.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

async function pending(url: string) {
  const app = await appMongo.db.integrationApps.create({
    name: `hook-del-${crypto.randomUUID()}`,
    scopes: ["calls"],
    status: "active",
    messageRetentionDays: null,
    webhookUrl: url,
    webhookSecret: serverWebhookSealer.seal("x", "whsec_x"),
    webhookDisabledAt: null,
  } as never);
  // The secret is sealed under the app's id.
  await appMongo.db.integrationApps.raw.updateOne(
    { _id: app._id },
    {
      $set: {
        webhookSecret: serverWebhookSealer.seal(String(app._id), "whsec_x"),
      },
    },
  );
  const delivery = await appMongo.db.integrationWebhookDeliveries.create({
    appId: String(app._id),
    eventId: crypto.randomUUID(),
    type: "ping",
    body: "{}",
    status: "pending",
    attempts: 0,
    lastStatus: null,
    lastAttemptAt: null,
    deliveredAt: null,
  });
  return String(delivery._id);
}

function worker(addresses: string[]) {
  const calls: string[] = [];
  return {
    calls,
    delivery: new WebhookDelivery({
      mongo: appMongo,
      sealer: serverWebhookSealer,
      fetch: async (url) => {
        calls.push(url);
        return { status: 200 };
      },
      resolve: async () => addresses,
      now: () => new Date(),
      dev: false,
    }),
  };
}
const run = (w: ReturnType<typeof worker>, id: string) =>
  w.delivery.deliver(id, { number: 1, of: 6 }, new AbortController().signal);
const statusOf = async (id: string) =>
  (await appMongo.db.integrationWebhookDeliveries.findById(id))?.status;

describe("the address at delivery time", () => {
  test("a name that resolves to a private or metadata address is never called", async () => {
    for (const address of [
      "10.0.0.5",
      "169.254.169.254",
      "127.0.0.1",
      "fd00::1",
    ]) {
      const w = worker(["8.8.8.8", address]);
      const id = await pending("https://hooks.example/in");
      await run(w, id);
      expect(w.calls).toEqual([]);
      expect(await statusOf(id)).toBe("failed");
    }
  });

  test("a name that resolves to public addresses only is called", async () => {
    const w = worker(["8.8.8.8", "2606:4700::1111"]);
    const id = await pending("https://hooks.example/in");
    await run(w, id);
    expect(w.calls).toEqual(["https://hooks.example/in"]);
    expect(await statusOf(id)).toBe("delivered");
  });

  test("an address stored before the guard, or one that resolves to nothing, is refused", async () => {
    const literal = worker(["8.8.8.8"]);
    const id = await pending("https://10.0.0.5/in");
    await run(literal, id);
    expect(literal.calls).toEqual([]);
    expect(await statusOf(id)).toBe("failed");
    const none = worker([]);
    const other = await pending("https://hooks.example/in");
    await run(none, other);
    expect(none.calls).toEqual([]);
  });
});
