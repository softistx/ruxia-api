import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { memoryDedupeStore } from "@softistx/alxia-clavix/webhooks";
import type { ClavixUser } from "./clavix-users";
import {
  type ClavixWebhookPorts,
  clavixWebhooksOf,
  noClavixWebhooks,
  serverClavixWebhooks,
} from "./clavix-webhooks";

const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
const ada: ClavixUser = {
  email: "ada@example.test",
  emailVerified: true,
  name: "Ada Lovelace",
  givenName: "Ada",
  familyName: "Lovelace",
  locale: "fr",
  picture: "https://id.example.test/p/1.png",
};

function setup(user: ClavixUser | null, member = true) {
  const stored: Array<[string, unknown]> = [];
  const ports: ClavixWebhookPorts = {
    users: { user: async () => user },
    profile: async (sub, profile) => {
      stored.push([sub, profile]);
      return true;
    },
    isMember: async () => member,
  };
  const webhooks = clavixWebhooksOf(ports, {
    secret,
    dedupe: memoryDedupeStore(),
  });
  return { stored, webhooks };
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
    test(`${type} re-reads the user and stores their profile`, async () => {
      const { stored, webhooks } = setup(ada);
      expect(await webhooks.receive(delivery(type))).toBe(200);
      expect(stored).toEqual([["sub-1", ada]]);
    });
  }

  test("a redelivery is stored once", async () => {
    const { stored, webhooks } = setup(ada);
    expect(
      await webhooks.receive(delivery("user.avatarChanged", "msg_1")),
    ).toBe(200);
    expect(
      await webhooks.receive(delivery("user.avatarChanged", "msg_1")),
    ).toBe(200);
    expect(stored).toHaveLength(1);
  });

  test("a user Clavix no longer has, or no member of ours, stores nothing", async () => {
    const gone = setup(null);
    expect(await gone.webhooks.receive(delivery("user.profileUpdated"))).toBe(
      200,
    );
    expect(gone.stored).toEqual([]);
    const stranger = setup(ada, false);
    expect(
      await stranger.webhooks.receive(delivery("user.profileUpdated")),
    ).toBe(200);
    expect(stranger.stored).toEqual([]);
  });

  test("a bad signature is 401 and stores nothing", async () => {
    const { stored, webhooks } = setup(ada);
    const request = delivery("user.profileUpdated");
    request.headers.set("webhook-signature", "v1,AAAA");
    expect(await webhooks.receive(request)).toBe(401);
    expect(stored).toEqual([]);
  });
});

describe("serverClavixWebhooks", () => {
  test("without a secret file the route answers 503 so Clavix retries", async () => {
    const ports = setup(ada);
    expect(serverClavixWebhooks({} as ClavixWebhookPorts, undefined)).toBe(
      noClavixWebhooks,
    );
    expect(
      await noClavixWebhooks.receive(delivery("user.profileUpdated")),
    ).toBe(503);
    expect(ports.stored).toEqual([]);
  });
});
