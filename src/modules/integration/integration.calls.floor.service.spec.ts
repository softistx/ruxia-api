import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { noWebhookEvents } from "~/webhooks";
import { recordingRelay, specLiveAccess } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";
import type { CallLiveEvent, CallLiveEvents } from "./integration.calls.live";
import { participantKey } from "./integration.calls.rules";
import { IntegrationCallsService } from "./integration.calls.service";
import type { IntegrationViewer } from "./integration.service";

const app: IntegrationViewer = {
  appId: `test-floor-${crypto.randomUUID()}`,
  appName: "floor",
  keyId: "0".repeat(16),
  scopes: ["calls"],
};
const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST" = "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const who = (sub: string) => ({ iss: ISS, sub });

const told: { callId: string; event: CallLiveEvent }[] = [];
const live: CallLiveEvents = {
  publish: async (callId, event) => {
    told.push({ callId, event: event as CallLiveEvent });
  },
  subscribe: async function* () {},
};
const types = () => told.map((t) => t.event.type);

const wavix: WavixPorts = {
  ...noWavix,
  minter: {
    mint: async () => "agent",
    mintForTransports: async () => ({ webtransport: "wt", websocket: "ws" }),
  },
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
  tokenSeconds: 60,
};
const relay = recordingRelay();
const service = new IntegrationCallsService({
  mongo: appMongo,
  wavix,
  events: noWebhookEvents,
  live,
  access: specLiveAccess,
  relay: relay.relay,
  relayEvents: false,
  warn: () => {},
  classMax: 250,
  now: () => new Date(),
});

const clean = () =>
  appMongo.db.integrationCalls.raw.deleteMany({ appId: app.appId });
beforeEach(async () => {
  told.length = 0;
  relay.closed.length = 0;
  await clean();
});
afterAll(clean);

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
  return undefined;
};

let n = 0;
const classCall = (guests = 3) =>
  service.create(app, {
    namespace: "school",
    ref: `floor-${++n}`,
    kind: "VIDEO",
    mode: "CLASS",
    participants: [
      person("teacher", "HOST"),
      ...Array.from({ length: guests }, (_, i) => person(`g${i}`)),
    ],
  });
const id = (call: { _id: unknown }) => String(call._id);

describe("hands", () => {
  test("a hand goes up once, in order, and down again", async () => {
    const call = await classCall();
    await service.setHand(app, id(call), who("g1"), true);
    await service.setHand(app, id(call), who("g0"), true);
    const again = await service.setHand(app, id(call), who("g1"), true);
    expect(again.hands.map((h) => h.sub)).toEqual(["g1", "g0"]);
    expect(types()).toEqual(["hand", "hand"]);
    const lowered = await service.setHand(app, id(call), who("g1"), false);
    expect(lowered.hands.map((h) => h.sub)).toEqual(["g0"]);
  });

  test("a meeting, an unlisted person and an ended class are refused", async () => {
    const meeting = await service.create(app, {
      namespace: "school",
      ref: "m",
      kind: "AUDIO",
      participants: [person("a", "HOST"), person("b")],
    });
    expect(
      await codeOf(service.setHand(app, id(meeting), who("b"), true)),
    ).toBe("integration.errors.not-class-call");
    const call = await classCall();
    expect(await codeOf(service.setHand(app, id(call), who("zz"), true))).toBe(
      "integration.errors.not-participant",
    );
    await service.end(app, id(call));
    expect(await codeOf(service.setHand(app, id(call), who("g0"), true))).toBe(
      "integration.errors.call-ended",
    );
  });
});

describe("the floor", () => {
  test("a host gives it, the hand goes down and the join publishes", async () => {
    const call = await classCall();
    await service.setHand(app, id(call), who("g0"), true);
    const given = await service.grantFloor(
      app,
      id(call),
      who("teacher"),
      who("g0"),
      ["AUDIO", "SCREEN"],
    );
    expect(given.hands).toEqual([]);
    expect(given.floor.map((f) => [f.sub, f.media])).toEqual([
      ["g0", ["AUDIO", "SCREEN"]],
    ]);
    const joined = await service.join(app, id(call), ISS, "g0");
    expect(joined.publish).toEqual(["AUDIO", "SCREEN"]);
    expect(joined.screenUser).toBe(`${joined.user}-screen`);
    expect(joined.live.url).toBe(
      `http://api.test/integration/calls/${id(call)}/live`,
    );
    expect(specLiveAccess.verify(joined.live.token)).toMatchObject({
      app: app.appId,
      call: id(call),
      key: participantKey(ISS, "g0"),
    });
    expect(types()).toEqual(["hand", "hand", "floor"]);
  });

  test("only a host gives it, to a guest, with media, six at most", async () => {
    const call = await classCall(8);
    const grant = (by: string, to: string, media: ("AUDIO" | "VIDEO")[]) =>
      service.grantFloor(app, id(call), who(by), who(to), media);
    expect(await codeOf(grant("g0", "g1", ["AUDIO"]))).toBe(
      "integration.errors.not-host",
    );
    expect(await codeOf(grant("teacher", "teacher", ["AUDIO"]))).toBe(
      "integration.errors.host-has-floor",
    );
    expect(await codeOf(grant("teacher", "zz", ["AUDIO"]))).toBe(
      "integration.errors.not-participant",
    );
    expect(await codeOf(grant("teacher", "g0", []))).toBe(
      "integration.errors.invalid-floor-media",
    );
    for (let i = 0; i < 6; i++) await grant("teacher", `g${i}`, ["AUDIO"]);
    expect(await codeOf(grant("teacher", "g6", ["AUDIO"]))).toBe(
      "integration.errors.floor-full",
    );
    const changed = await grant("teacher", "g0", ["VIDEO"]);
    expect(changed.floor).toHaveLength(6);
    expect(changed.floor[0]?.media).toEqual(["VIDEO"]);
  });

  test("taking it back is idempotent and closes the guest's session", async () => {
    const call = await classCall();
    await service.grantFloor(app, id(call), who("teacher"), who("g0"), [
      "AUDIO",
    ]);
    told.length = 0;
    const back = await service.revokeFloor(
      app,
      id(call),
      who("teacher"),
      who("g0"),
    );
    expect(back.floor).toEqual([]);
    expect(relay.closed).toHaveLength(1);
    expect(relay.closed[0]?.participant).toBe(participantKey(ISS, "g0"));
    await service.revokeFloor(app, id(call), who("teacher"), who("g0"));
    expect(types()).toEqual(["floor"]);
    expect((await service.join(app, id(call), ISS, "g0")).publish).toEqual([]);
  });

  test("muting trims the media, drops the floor with the last one", async () => {
    const call = await classCall();
    await service.grantFloor(app, id(call), who("teacher"), who("g0"), [
      "AUDIO",
      "VIDEO",
    ]);
    const some = await service.muteParticipant(
      app,
      id(call),
      who("teacher"),
      who("g0"),
      ["AUDIO"],
    );
    expect(some.floor[0]?.media).toEqual(["VIDEO"]);
    const none = await service.muteParticipant(
      app,
      id(call),
      who("teacher"),
      who("g0"),
      ["VIDEO"],
    );
    expect(none.floor).toEqual([]);
    expect(types()).toEqual(["floor", "mute", "mute"]);
    expect(relay.closed).toHaveLength(2);
  });
});

describe("the live events of the roster and the end", () => {
  test("adding and removing tell the roster, removing takes the floor too", async () => {
    const call = await classCall();
    await service.grantFloor(app, id(call), who("teacher"), who("g0"), [
      "AUDIO",
    ]);
    told.length = 0;
    await service.addParticipants(app, id(call), [person("new")]);
    const left = await service.removeParticipants(app, id(call), [who("g0")]);
    expect(left.floor).toEqual([]);
    expect(told.map((t) => [t.event.type, t.event.change])).toEqual([
      ["roster", "added"],
      ["roster", "removed"],
    ]);
    expect(relay.closed).toHaveLength(1);
  });

  test("ending tells the stream, once", async () => {
    const call = await classCall();
    await service.end(app, id(call));
    await service.end(app, id(call));
    expect(types()).toEqual(["ended"]);
    expect(told[0]?.event.reason).toBe("REQUESTED");
  });
});
