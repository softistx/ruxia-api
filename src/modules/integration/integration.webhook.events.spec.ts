import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { recordingEvents } from "~/webhooks";
import { quietLive } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";
import { EXPIRE_AFTER_MS } from "./integration.calls.rules";
import { IntegrationCallsService } from "./integration.calls.service";
import { IntegrationCallsSweep } from "./integration.calls.sweep";
import { IntegrationMessagesService } from "./integration.messages.service";
import type { IntegrationViewer } from "./integration.service";

const t0 = new Date();
let clock = t0;
const now = () => clock;
const at = (ms: number) => {
  clock = new Date(t0.getTime() + ms);
};

const app: IntegrationViewer = {
  appId: `test-hook-${crypto.randomUUID()}`,
  appName: "hook",
  keyId: "0".repeat(16),
  scopes: ["calls", "messages"],
};
const ISS = "https://id.example";

const wavix: WavixPorts = {
  ...noWavix,
  minter: {
    mint: async () => "agent",
    mintForTransports: async () => ({ webtransport: "wt", websocket: "ws" }),
  },
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
  tokenSeconds: 60,
};

const clean = async () => {
  const filter = { appId: app.appId };
  await appMongo.db.integrationCalls.raw.deleteMany(filter);
  await appMongo.db.integrationConversations.raw.deleteMany(filter);
  await appMongo.db.integrationMessages.raw.deleteMany(filter);
};
beforeEach(async () => {
  at(0);
  await clean();
});
afterAll(clean);

const callInput = (ref: string) => ({
  namespace: "clinic",
  ref,
  kind: "VIDEO" as const,
  participants: [
    { iss: ISS, sub: "doc", displayName: "Doc", role: "HOST" as const },
    { iss: ISS, sub: "pat", displayName: "Pat", role: "GUEST" as const },
  ],
});

describe("message.posted", () => {
  test("a new message is told once, a replay never, and no text travels", async () => {
    const { events, published } = recordingEvents();
    const service = new IntegrationMessagesService({
      mongo: appMongo,
      events,
      now,
    });
    const conversation = await service.create(app, {
      namespace: "clinic",
      ref: "visit-1",
      participants: [
        { iss: ISS, sub: "doc", displayName: "Doc", role: "staff" },
        { iss: ISS, sub: "pat", displayName: "Pat", role: "patient" },
      ],
    });
    const post = () =>
      service.post(app, {
        conversationId: String(conversation._id),
        sender: { iss: ISS, sub: "pat" },
        text: "a private sentence",
        clientId: "c-1",
      });
    await post();
    await post();
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      appId: app.appId,
      type: "message.posted",
      namespace: "clinic",
      data: { conversationId: String(conversation._id), sub: "pat", seq: 1 },
    });
    expect(JSON.stringify(published)).not.toContain("a private sentence");
  });
});

describe("calls", () => {
  const kit = () => {
    const { events, published } = recordingEvents();
    const service = new IntegrationCallsService({
      mongo: appMongo,
      wavix,
      events,
      ...quietLive,
      now,
    });
    return { events, published, service };
  };

  test("call.joined is told for the first join of a participant only", async () => {
    const { published, service } = kit();
    const id = String((await service.create(app, callInput("c1")))._id);
    await service.join(app, id, ISS, "doc");
    await service.join(app, id, ISS, "doc");
    await service.join(app, id, ISS, "pat");
    expect(published.map((e) => [e.type, e.data["sub"]])).toEqual([
      ["call.joined", "doc"],
      ["call.joined", "pat"],
    ]);
  });

  test("call.ended is told once when the call is ended on request", async () => {
    const { published, service } = kit();
    const id = String((await service.create(app, callInput("c2")))._id);
    await service.end(app, id);
    await service.end(app, id);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      type: "call.ended",
      data: { callId: id, reason: "REQUESTED" },
    });
  });

  test("call.ended is told once when a stale call expires, by a read or the sweep", async () => {
    const { events, published, service } = kit();
    const read = String((await service.create(app, callInput("c3")))._id);
    const swept = String((await service.create(app, callInput("c4")))._id);
    at(EXPIRE_AFTER_MS + 1000);
    await service.find(app, read);
    await service.find(app, read);
    expect(published.map((e) => e.data["callId"])).toEqual([read]);
    const sweep = new IntegrationCallsSweep({
      mongo: appMongo,
      events,
      live: quietLive.live,
      now,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    });
    await sweep.tick();
    await sweep.tick();
    const ended = published.filter((e) => e.data["callId"] === swept);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({
      type: "call.ended",
      data: { reason: "EXPIRED" },
    });
  });
});
