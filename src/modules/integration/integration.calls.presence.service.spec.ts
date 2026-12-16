import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { RelayEvent } from "@softistx/wavix-server";
import { recordingEvents } from "~/webhooks";
import { quietLive } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import { noWavix } from "../voice/voice.wavix";
import { connectedSeconds } from "./integration.calls.presence.rules";
import { IntegrationCallsPresence } from "./integration.calls.presence.service";
import { participantKey, roomOf } from "./integration.calls.rules";
import { IntegrationCallsService } from "./integration.calls.service";
import type { IntegrationViewer } from "./integration.service";

const app: IntegrationViewer = {
  appId: `test-presence-${crypto.randomUUID()}`,
  appName: "presence",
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
const key = (sub: string) => participantKey(ISS, sub);

const { events, published } = recordingEvents();
const live = quietLive.live;
const warnings: string[] = [];
const presence = new IntegrationCallsPresence({
  mongo: appMongo,
  events,
  live,
  warn: (message) => warnings.push(message),
});
const service = new IntegrationCallsService({
  mongo: appMongo,
  wavix: noWavix,
  events,
  ...quietLive,
  relayEvents: true,
  now: () => new Date(),
});

const clean = () =>
  appMongo.db.integrationCalls.raw.deleteMany({ appId: app.appId });
beforeEach(async () => {
  published.length = 0;
  warnings.length = 0;
  await clean();
});
afterAll(clean);

let n = 0;
const classCall = () =>
  service.create(app, {
    namespace: "school",
    ref: `lesson-${++n}`,
    kind: "VIDEO",
    mode: "CLASS",
    participants: [person("teacher", "HOST"), person("kid")],
  });

const T0 = Date.parse("2027-01-14T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const opened = (
  call: { _id: unknown },
  sub: string,
  sessionId: string,
  seconds: number,
): RelayEvent => ({
  type: "session.opened",
  room: roomOf(app.appId, String(call._id)),
  participant: key(sub),
  sessionId,
  at: iso(seconds),
});
const closed = (
  call: { _id: unknown },
  sub: string,
  sessionId: string,
  seconds: number,
  reason: "LEFT" | "DROPPED" | "CLOSED" = "LEFT",
): RelayEvent => ({
  type: "session.closed",
  room: roomOf(app.appId, String(call._id)),
  participant: key(sub),
  sessionId,
  at: iso(seconds),
  reason,
});

const sessionsOf = async (call: { _id: unknown }, sub: string) =>
  (
    await appMongo.db.integrationCalls.findFirst({
      _id: call._id as never,
      appId: app.appId,
    })
  )?.participants.find((p) => p.key === key(sub))?.sessions ?? [];

describe("the relay's session events", () => {
  test("an open then a close are stored and told as call.joined and call.left", async () => {
    const call = await classCall();
    expect(await presence.record(opened(call, "kid", "s1", 0))).toBe(
      "recorded",
    );
    expect(
      await presence.record(closed(call, "kid", "s1", 90, "DROPPED")),
    ).toBe("recorded");
    expect(await sessionsOf(call, "kid")).toEqual([
      {
        id: "s1",
        openedAt: new Date(iso(0)),
        closedAt: new Date(iso(90)),
        reason: "DROPPED",
      },
    ]);
    expect(published).toHaveLength(2);
    expect(published[0]).toMatchObject({
      appId: app.appId,
      type: "call.joined",
      data: {
        iss: ISS,
        sub: "kid",
        sessionId: "s1",
        at: new Date(iso(0)).toISOString(),
      },
    });
    expect(published[1]).toMatchObject({
      type: "call.left",
      data: {
        iss: ISS,
        sub: "kid",
        sessionId: "s1",
        reason: "DROPPED",
      },
    });
  });

  test("an event seen again changes and tells nothing", async () => {
    const call = await classCall();
    await presence.record(opened(call, "kid", "s1", 0));
    await presence.record(closed(call, "kid", "s1", 30));
    published.length = 0;
    expect(await presence.record(opened(call, "kid", "s1", 0))).toBe(
      "duplicate",
    );
    expect(await presence.record(closed(call, "kid", "s1", 99))).toBe(
      "duplicate",
    );
    expect(published).toEqual([]);
    const [only] = await sessionsOf(call, "kid");
    expect(only?.closedAt).toEqual(new Date(iso(30)));
  });

  test("a close that arrives first is kept, and the open fills its start", async () => {
    const call = await classCall();
    await presence.record(closed(call, "kid", "s1", 60));
    expect(await presence.record(opened(call, "kid", "s1", 10))).toBe(
      "recorded",
    );
    const [session] = await sessionsOf(call, "kid");
    expect(session).toMatchObject({
      id: "s1",
      openedAt: new Date(iso(10)),
      closedAt: new Date(iso(60)),
    });
    expect(
      connectedSeconds(await sessionsOf(call, "kid"), new Date(iso(500))),
    ).toBe(50);
  });

  test("attendance sums every session of a person, an open one counting to now", async () => {
    const call = await classCall();
    await presence.record(opened(call, "kid", "s1", 0));
    await presence.record(closed(call, "kid", "s1", 100));
    await presence.record(opened(call, "kid", "s2", 200));
    const sessions = await sessionsOf(call, "kid");
    expect(connectedSeconds(sessions, new Date(iso(260)))).toBe(160);
  });

  test("a room that is not an integration call, a stranger and another app are ignored", async () => {
    const call = await classCall();
    const base = opened(call, "kid", "s1", 0);
    expect(await presence.record({ ...base, room: "c-abc" })).toBe("ignored");
    expect(
      await presence.record({ ...base, participant: key("stranger") }),
    ).toBe("ignored");
    expect(
      await presence.record({
        ...base,
        room: roomOf("another-app", String(call._id)),
      }),
    ).toBe("ignored");
    expect(published).toEqual([]);
  });
});

describe("removing a person from a class", () => {
  test("tells call.left with the reason REMOVED, with their open session", async () => {
    const call = await classCall();
    await presence.record(opened(call, "kid", "s1", 0));
    published.length = 0;
    await service.removeParticipants(app, String(call._id), [
      { iss: ISS, sub: "kid" },
    ]);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      type: "call.left",
      data: { iss: ISS, sub: "kid", sessionId: "s1", reason: "REMOVED" },
    });
  });

  test("tells call.left without a session when they never connected", async () => {
    const call = await classCall();
    await service.removeParticipants(app, String(call._id), [
      { iss: ISS, sub: "kid" },
    ]);
    expect(published).toHaveLength(1);
    expect(published[0]?.data).toMatchObject({ sub: "kid", reason: "REMOVED" });
    expect(published[0]?.data).not.toHaveProperty("sessionId");
  });
});
