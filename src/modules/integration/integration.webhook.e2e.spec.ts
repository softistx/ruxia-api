import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { recordingQueue } from "~/webhooks";
import { appMongo } from "../../config/db";
import {
  serverWebhookDev,
  serverWebhookFetch,
  serverWebhookResolve,
  serverWebhookSealer,
} from "../../config/webhooks";
import { WebhookDelivery } from "./integration.webhook.delivery";
import { verifyWebhook } from "./integration.webhook.rules";

const CREATE_APP = graphql(`
  mutation WebhookCreateApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);

const SET_WEBHOOK = graphql(`
  mutation WebhookSet($id: ID!, $url: String) {
    setIntegrationAppWebhook(id: $id, url: $url) {
      secret
      app { id webhookUrl webhookActive webhookDisabledAt }
    }
  }
`);

const ROTATE = graphql(`
  mutation WebhookRotate($id: ID!) {
    rotateIntegrationWebhookSecret(id: $id) { secret app { id } }
  }
`);

const PING = graphql(`
  mutation WebhookPing($appId: ID!) {
    sendIntegrationTestWebhook(appId: $appId) {
      id eventId type status attempts
    }
  }
`);

const DELIVERIES = graphql(`
  query WebhookDeliveries($appId: ID!, $first: Int) {
    integrationWebhookDeliveries(appId: $appId, first: $first) {
      id eventId type status attempts lastStatus deliveredAt
    }
  }
`);

type Received = { headers: Headers; body: string };

// A consumer that answers `status` and keeps what it was sent.
function receiver(status: () => number) {
  const received: Received[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      received.push({ headers: request.headers, body: await request.text() });
      return new Response(null, { status: status() });
    },
  });
  return { received, server, url: `http://127.0.0.1:${server.port}/hook` };
}

const clean = async () => {
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.integrationWebhookDeliveries.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

async function admin() {
  const { queue, queued } = recordingQueue();
  const kit = authApp(undefined, { webhookQueue: queue });
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, {
      variables: { name: "consumer-hook", scopes: ["calls", "messages"] },
    })
  ).data?.createIntegrationApp;
  return { kit, zoe, queued, appId: app?.id as string };
}

const run = (deliveryId: string, number: number) =>
  new WebhookDelivery({
    mongo: appMongo,
    sealer: serverWebhookSealer,
    fetch: serverWebhookFetch,
    resolve: serverWebhookResolve,
    now: () => new Date(),
    dev: serverWebhookDev,
  })
    .deliver(deliveryId, { number, of: 6 }, new AbortController().signal)
    .then(
      () => null,
      (error: Error) => error.message,
    );

describe("the webhook of an app over /graphql", () => {
  test("the secret is answered once, sealed at rest, and a rotation replaces it", async () => {
    const { zoe, appId } = await admin();
    const sink = receiver(() => 200);
    const first = (
      await zoe.query(SET_WEBHOOK, { variables: { id: appId, url: sink.url } })
    ).data?.setIntegrationAppWebhook;
    expect(first?.secret).toMatch(/^whsec_/);
    expect(first?.app).toMatchObject({
      webhookUrl: sink.url,
      webhookActive: true,
      webhookDisabledAt: null,
    });
    const again = (
      await zoe.query(SET_WEBHOOK, { variables: { id: appId, url: sink.url } })
    ).data?.setIntegrationAppWebhook;
    expect(again?.secret).toBeNull();
    const stored = await appMongo.db.integrationApps.raw.findOne({});
    expect(JSON.stringify(stored)).not.toContain(first?.secret as string);
    const rotated = (await zoe.query(ROTATE, { variables: { id: appId } })).data
      ?.rotateIntegrationWebhookSecret;
    expect(rotated?.secret).toMatch(/^whsec_/);
    expect(rotated?.secret).not.toBe(first?.secret);
    sink.server.stop(true);
  });

  test("a ping is delivered, signed, and shows in the history", async () => {
    const { zoe, appId, queued } = await admin();
    const sink = receiver(() => 200);
    const secret = (
      await zoe.query(SET_WEBHOOK, { variables: { id: appId, url: sink.url } })
    ).data?.setIntegrationAppWebhook.secret as string;
    const sent = (await zoe.query(PING, { variables: { appId } })).data
      ?.sendIntegrationTestWebhook;
    expect(sent).toMatchObject({
      type: "ping",
      status: "pending",
      attempts: 0,
    });
    expect(queued).toEqual([sent?.id as string]);
    expect(await run(sent?.id as string, 1)).toBeNull();
    const call = sink.received[0] as Received;
    expect(call.headers.get("x-ruxia-event")).toBe("ping");
    expect(call.headers.get("x-ruxia-delivery")).toBe(sent?.eventId as string);
    expect(
      verifyWebhook({
        secret,
        timestamp: call.headers.get("x-ruxia-timestamp") as string,
        body: call.body,
        signature: call.headers.get("x-ruxia-signature") as string,
        nowMs: Date.now(),
      }),
    ).toBe(true);
    expect(JSON.parse(call.body)).toMatchObject({ type: "ping", appId });
    const history = (await zoe.query(DELIVERIES, { variables: { appId } })).data
      ?.integrationWebhookDeliveries;
    expect(history).toMatchObject([
      { status: "delivered", attempts: 1, lastStatus: 200 },
    ]);
    sink.server.stop(true);
  });

  test("a refusal is tried again, the last attempt fails, a 410 turns the webhook off", async () => {
    const { zoe, appId } = await admin();
    let status = 503;
    const sink = receiver(() => status);
    await zoe.query(SET_WEBHOOK, { variables: { id: appId, url: sink.url } });
    const id = (await zoe.query(PING, { variables: { appId } })).data
      ?.sendIntegrationTestWebhook.id as string;
    const state = async () =>
      (await zoe.query(DELIVERIES, { variables: { appId } })).data
        ?.integrationWebhookDeliveries[0];
    expect(await run(id, 1)).toContain("503");
    expect(await state()).toMatchObject({ status: "retrying", attempts: 1 });
    expect(await run(id, 6)).toContain("503");
    expect(await state()).toMatchObject({ status: "failed", attempts: 6 });
    status = 410;
    expect(await run(id, 2)).toBeNull();
    expect(await state()).toMatchObject({ status: "gone", lastStatus: 410 });
    const app = (
      await zoe.query(SET_WEBHOOK, { variables: { id: appId, url: sink.url } })
    ).data?.setIntegrationAppWebhook.app;
    expect(app?.webhookActive).toBe(true);
    sink.server.stop(true);
  });

  test("bad addresses, a missing webhook and a member are refused", async () => {
    const { kit, zoe, appId } = await admin();
    const set = (url: string | null) =>
      zoe.query(SET_WEBHOOK, { variables: { id: appId, url } });
    expect(codeOf(await set("http://hooks.example/in"))).toBe(
      "integration.errors.invalid-webhook-url",
    );
    expect(codeOf(await zoe.query(PING, { variables: { appId } }))).toBe(
      "integration.errors.webhook-not-configured",
    );
    expect(codeOf(await zoe.query(ROTATE, { variables: { id: appId } }))).toBe(
      "integration.errors.webhook-not-configured",
    );
    const ada = kit.client(
      (await signedInAccount(kit, { role: "member" })).token,
    );
    expect(codeOf(await ada.query(PING, { variables: { appId } }))).toBe(
      "auth.errors.forbidden",
    );
    expect(codeOf(await ada.query(DELIVERIES, { variables: { appId } }))).toBe(
      "auth.errors.forbidden",
    );
    await set("https://hooks.example/in");
    expect((await set(null)).data?.setIntegrationAppWebhook.app).toMatchObject({
      webhookUrl: null,
      webhookActive: false,
    });
  });
});
