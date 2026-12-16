import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";
import { roomOf } from "./integration.calls.rules";

const CREATE_APP = graphql(`
  mutation IntegrationPresenceApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id }
  }
`);
const CREATE_KEY = graphql(`
  mutation IntegrationPresenceKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);
const CREATE_CLASS = graphql(`
  mutation IntegrationPresenceCreate($input: CreateIntegrationCallInput!) {
    createIntegrationCall(input: $input) { id }
  }
`);
const ATTENDANCE = graphql(`
  query IntegrationPresenceRead($id: ID!) {
    integrationCall(id: $id) {
      participants { sub connected connectedSeconds }
    }
  }
`);

const clean = async () => {
  await appMongo.db.integrationCalls.raw.deleteMany({});
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

const wavix: WavixPorts = {
  ...noWavix,
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
};

const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes as ArrayBuffer).toString("base64url");

async function relayKeys() {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const x = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { pair, x };
}

async function setup() {
  const keys = await relayKeys();
  const kit = authApp(undefined, {
    wavix,
    relayEventKeys: [{ x: keys.x, kid: "k1" }],
  });
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, {
      variables: { name: "presence-e2e", scopes: ["calls"] },
    })
  ).data?.createIntegrationApp;
  const service = kit.client(
    (await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } }))
      .data?.createIntegrationKey.key as string,
  );
  const made = await service.query(CREATE_CLASS, {
    variables: {
      input: {
        namespace: "school",
        ref: "lesson",
        kind: "VIDEO" as const,
        mode: "CLASS" as const,
        participants: [person("teacher", "HOST"), person("kid", "GUEST")],
      },
    },
  });
  const callId = made.data?.createIntegrationCall.id as string;
  const post = async (
    body: string,
    options: {
      key?: CryptoKey;
      timestamp?: number;
      headers?: Record<string, string>;
    } = {},
  ) => {
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
    const signature = b64url(
      await crypto.subtle.sign(
        "Ed25519",
        options.key ?? keys.pair.privateKey,
        new TextEncoder().encode(`${timestamp}.${body}`),
      ),
    );
    return kit.app.fetch(
      new Request("https://api.ruxia.test/integration/relay/events", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "wavix-key-id": "k1",
          "wavix-timestamp": String(timestamp),
          "wavix-signature": signature,
          ...options.headers,
        },
        body,
      }),
    );
  };
  const appId = app?.id as string;
  const event = (
    type: "session.opened" | "session.closed",
    sub: string,
    sessionId: string,
    at: Date,
  ) =>
    JSON.stringify({
      type,
      room: roomOf(appId, callId),
      participant: participantOf(sub),
      sessionId,
      at: at.toISOString(),
      ...(type === "session.closed" && { reason: "LEFT" }),
    });
  const read = async () =>
    (await service.query(ATTENDANCE, { variables: { id: callId } })).data
      ?.integrationCall.participants;
  return { kit, service, callId, post, event, read, appId };
}

const participantOf = (sub: string) => {
  // The derived relay id, as the API computes it.
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  return `p-${createHash("sha256").update(`${ISS}\n${sub}`).digest("hex").slice(0, 24)}`;
};

describe("POST /integration/relay/events", () => {
  test("a signed open is stored, and attendance reads it", async () => {
    const { post, event, read } = await setup();
    const opened = new Date(Date.now() - 120_000);
    const answer = await post(event("session.opened", "kid", "s1", opened));
    expect(answer.status).toBe(200);
    const kid = (await read())?.find((p) => p.sub === "kid");
    expect(kid?.connected).toBe(true);
    expect(kid?.connectedSeconds).toBeGreaterThanOrEqual(119);
    const closed = await post(
      event("session.closed", "kid", "s1", new Date(opened.getTime() + 60_000)),
    );
    expect(closed.status).toBe(200);
    const after = (await read())?.find((p) => p.sub === "kid");
    expect(after).toMatchObject({ connected: false, connectedSeconds: 60 });
    expect((await read())?.find((p) => p.sub === "teacher")).toMatchObject({
      connected: false,
      connectedSeconds: 0,
    });
  });

  test("a replay changes nothing and still answers 200", async () => {
    const { post, event, read } = await setup();
    const body = event("session.opened", "kid", "s1", new Date());
    expect((await post(body)).status).toBe(200);
    expect((await post(body)).status).toBe(200);
    const calls = await appMongo.db.integrationCalls.raw.find({}).toArray();
    const kid = calls[0]?.participants.find((p) => p.sub === "kid");
    expect(kid?.sessions).toHaveLength(1);
    expect((await read())?.find((p) => p.sub === "kid")?.connected).toBe(true);
  });

  test("a bad signature is 401 and stores nothing", async () => {
    const { post, event, read } = await setup();
    const other = await relayKeys();
    const answer = await post(
      event("session.opened", "kid", "s1", new Date()),
      {
        key: other.pair.privateKey,
      },
    );
    expect(answer.status).toBe(401);
    expect(codeOf(await answer.json())).toBe(
      "integration.errors.relay-event-unauthorized",
    );
    expect((await read())?.find((p) => p.sub === "kid")?.connected).toBe(false);
  });

  test("a body altered after signing is 401", async () => {
    const { kit, post, event } = await setup();
    const signed = await post(event("session.opened", "kid", "s1", new Date()));
    expect(signed.status).toBe(200);
    const forged = await kit.app.fetch(
      new Request("https://api.ruxia.test/integration/relay/events", {
        method: "POST",
        headers: {
          "wavix-key-id": "k1",
          "wavix-timestamp": String(Math.floor(Date.now() / 1000)),
          "wavix-signature": b64url(new Uint8Array(64)),
        },
        body: event("session.opened", "teacher", "s2", new Date()),
      }),
    );
    expect(forged.status).toBe(401);
  });

  test("a stale timestamp is 401", async () => {
    const { post, event } = await setup();
    const answer = await post(
      event("session.opened", "kid", "s1", new Date()),
      {
        timestamp: Math.floor(Date.now() / 1000) - 3600,
      },
    );
    expect(answer.status).toBe(401);
  });

  test("a missing signature header is 401", async () => {
    const { kit, event } = await setup();
    const answer = await kit.app.fetch(
      new Request("https://api.ruxia.test/integration/relay/events", {
        method: "POST",
        body: event("session.opened", "kid", "s1", new Date()),
      }),
    );
    expect(answer.status).toBe(401);
  });

  test("an unknown room is answered 200 and stores nothing", async () => {
    const { post, read } = await setup();
    const answer = await post(
      JSON.stringify({
        type: "session.opened",
        room: "c-someone",
        participant: "p-000000000000000000000000",
        sessionId: "s9",
        at: new Date().toISOString(),
      }),
    );
    expect(answer.status).toBe(200);
    expect((await read())?.every((p) => !p.connected)).toBe(true);
  });

  test("without an events key every event is refused", async () => {
    const kit = authApp(undefined, { wavix });
    const answer = await kit.app.fetch(
      new Request("https://api.ruxia.test/integration/relay/events", {
        method: "POST",
        headers: {
          "wavix-key-id": "k1",
          "wavix-timestamp": String(Math.floor(Date.now() / 1000)),
          "wavix-signature": b64url(new Uint8Array(64)),
        },
        body: "{}",
      }),
    );
    expect(answer.status).toBe(401);
  });
});
