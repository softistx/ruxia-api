import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { recordingEvents } from "~/webhooks";
import { appMongo } from "../../config/db";
import { serverWebhookSealer } from "../../config/webhooks";
import { IntegrationWebhookService } from "./integration.webhook.service";

const clean = () =>
  appMongo.db.integrationApps.raw.deleteMany({ name: /^hook-svc-/ });
beforeEach(clean);
afterAll(clean);

const service = new IntegrationWebhookService({
  mongo: appMongo,
  sealer: serverWebhookSealer,
  events: recordingEvents().events,
  dev: true,
  now: () => new Date(),
});

const makeApp = async () =>
  String(
    (
      await appMongo.db.integrationApps.create({
        name: `hook-svc-${crypto.randomUUID()}`,
        scopes: ["calls"],
        status: "active",
        messageRetentionDays: null,
        webhookUrl: null,
        webhookSecret: null,
        webhookDisabledAt: null,
      } as never)
    )._id,
  );

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
  return undefined;
};

describe("the address and the secret", () => {
  test("the first address makes the secret, a later one keeps it, null clears all", async () => {
    const id = await makeApp();
    const first = await service.set(id, "https://hooks.example/a");
    expect(first.secret).toMatch(/^whsec_/);
    const stored = await appMongo.db.integrationApps.findById(id);
    expect(stored?.webhookSecret).not.toContain(first.secret as string);
    const second = await service.set(id, "https://hooks.example/b");
    expect(second.secret).toBeNull();
    expect(second.app.webhookUrl).toBe("https://hooks.example/b");
    const cleared = await service.set(id, null);
    expect(cleared.app).toMatchObject({
      webhookUrl: null,
      webhookSecret: null,
      webhookDisabledAt: null,
    });
  });

  test("a bad address is refused and a rotation needs an address", async () => {
    const id = await makeApp();
    expect(await codeOf(service.set(id, "http://hooks.example/a"))).toBe(
      "integration.errors.invalid-webhook-url",
    );
    expect(await codeOf(service.rotate(id))).toBe(
      "integration.errors.webhook-not-configured",
    );
    const { secret } = await service.set(id, "https://hooks.example/a");
    const rotated = await service.rotate(id);
    expect(rotated.secret).not.toBe(secret);
  });

  test("a ping needs a webhook, and an unknown app is 404", async () => {
    const id = await makeApp();
    expect(await codeOf(service.test(id))).toBe(
      "integration.errors.webhook-not-configured",
    );
    expect(await codeOf(service.history("000000000000000000000000", 5))).toBe(
      "integration.errors.app-not-found",
    );
  });
});
