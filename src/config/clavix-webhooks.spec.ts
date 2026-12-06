import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { memoryDedupeStore } from "@softistx/alxia-clavix/webhooks";
import {
  type ClavixWebhookPorts,
  clavixWebhooksOf,
  noClavixWebhooks,
  serverClavixWebhooks,
} from "./clavix-webhooks";

const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
function setup(member = true) {
  const forgotten: string[] = [];
  const ports: ClavixWebhookPorts = {
    profiles: {
      forget: async (sub) => {
        forgotten.push(sub);
      },
    },
    isMember: async () => member,
  };
  const webhooks = clavixWebhooksOf(ports, {
    secret,
    dedupe: memoryDedupeStore(),
  });
  return { forgotten, webhooks };
}

function delivery(type: string, id = `msg_${Bun.randomUUIDv7()}`) {
  const body = JSON.stringify({
    type,
    timestamp: new Date().toISOString(),
    data: { userId: "sub-1" },
  });
  const at = new Date();
  const seconds = Math.floor(at.getTime() / 1000);
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signature = `v1,${createHmac("sha256", key).update(`${id}.${seconds}.${body}`).digest("base64")}`;
  return new Request("https://x.test/webhooks/clavix", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": String(seconds),
      "webhook-signature": signature,
    },
    body,
  });
}

describe("clavixWebhooksOf", () => {
  for (const type of [
    "user.profileUpdated",
    "user.avatarChanged",
    "user.avatarRemoved",
  ]) {
    test(`${type} only forgets the cached profile`, async () => {
      const { forgotten, webhooks } = setup();
      expect(await webhooks.receive(delivery(type))).toBe(200);
      expect(forgotten).toEqual(["sub-1"]);
    });
  }

  test("a redelivery is handled once", async () => {
    const { forgotten, webhooks } = setup();
    expect(
      await webhooks.receive(delivery("user.avatarChanged", "msg_1")),
    ).toBe(200);
    expect(
      await webhooks.receive(delivery("user.avatarChanged", "msg_1")),
    ).toBe(200);
    expect(forgotten).toHaveLength(1);
  });

  test("a user who is no member of ours forgets nothing", async () => {
    const stranger = setup(false);
    expect(
      await stranger.webhooks.receive(delivery("user.profileUpdated")),
    ).toBe(200);
    expect(stranger.forgotten).toEqual([]);
  });

  test("a bad signature is 401 and forgets nothing", async () => {
    const { forgotten, webhooks } = setup();
    const request = delivery("user.profileUpdated");
    request.headers.set("webhook-signature", "v1,AAAA");
    expect(await webhooks.receive(request)).toBe(401);
    expect(forgotten).toEqual([]);
  });
});

describe("serverClavixWebhooks", () => {
  test("without a secret file the route answers 503 so Clavix retries", async () => {
    const ports = setup();
    expect(serverClavixWebhooks({} as ClavixWebhookPorts, undefined)).toBe(
      noClavixWebhooks,
    );
    expect(
      await noClavixWebhooks.receive(delivery("user.profileUpdated")),
    ).toBe(503);
    expect(ports.forgotten).toEqual([]);
  });
});
