import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { noWebhookEvents } from "~/webhooks";
import { quietLive } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import {
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "../voice/voice.wavix";
import {
  EXPIRE_AFTER_MS,
  participantKey,
  roomOf,
} from "./integration.calls.rules";
import { IntegrationCallsService } from "./integration.calls.service";
import { IntegrationCallsSweep } from "./integration.calls.sweep";
import type { IntegrationViewer } from "./integration.service";

const t0 = new Date();
let clock = t0;
const now = () => clock;
const at = (ms: number) => {
  clock = new Date(t0.getTime() + ms);
};

const viewer = (appId: string): IntegrationViewer => ({
  appId,
  appName: appId,
  keyId: "0".repeat(16),
  scopes: ["calls"],
});
const appA = viewer(`test-a-${crypto.randomUUID()}`);
const appB = viewer(`test-b-${crypto.randomUUID()}`);

const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST" = "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const input = (ref = "appointment-1", namespace = "clinic") => ({
  namespace,
  ref,
  kind: "VIDEO" as const,
  participants: [person("doc", "HOST"), person("pat"), person("nurse")],
});

function kit(options: { down?: boolean } = {}) {
  const minted: Record<string, unknown>[] = [];
  const wavix: WavixPorts = {
    ...noWavix,
    minter: {
      mint: async () => "agent",
      mintForTransports: async (mintInput) => {
        if (options.down) throw new WavixUnavailable("down");
        minted.push(mintInput as unknown as Record<string, unknown>);
        return { webtransport: "wt", websocket: "ws" };
      },
    },
    relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
    tokenSeconds: 60,
  };
  return {
    minted,
    service: new IntegrationCallsService({
      mongo: appMongo,
      wavix,
      events: noWebhookEvents,
      ...quietLive,
      now,
    }),
  };
}

const clean = () =>
  appMongo.db.integrationCalls.raw.deleteMany({
    appId: { $in: [appA.appId, appB.appId] },
  });
beforeEach(async () => {
  at(0);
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

describe("creating a call", () => {
  test("it keeps the participants with derived keys, and no join yet", async () => {
    const { service } = kit();
    const call = await service.create(appA, input());
    expect(call).toMatchObject({
      appId: appA.appId,
      namespace: "clinic",
      ref: "appointment-1",
      kind: "VIDEO",
      state: "OPEN",
      endReason: null,
      firstJoinAt: null,
      endedAt: null,
    });
    expect(call.participants.map((p) => p.key)).toEqual(
      ["doc", "pat", "nurse"].map((sub) => participantKey(ISS, sub)),
    );
  });

  test("the same ref answers the same call; another namespace or app does not", async () => {
    const { service } = kit();
    const first = await service.create(appA, input());
    const again = await service.create(appA, input());
    expect(String(again._id)).toBe(String(first._id));
    expect(
      String((await service.create(appA, input("appointment-1", "other")))._id),
    ).not.toBe(String(first._id));
    expect(String((await service.create(appB, input()))._id)).not.toBe(
      String(first._id),
    );
  });

  test("a bad namespace or participant list is refused", async () => {
    const { service } = kit();
    expect(await codeOf(service.create(appA, input("r", "a b")))).toBe(
      "integration.errors.invalid-namespace",
    );
    expect(
      await codeOf(
        service.create(appA, { ...input(), participants: [person("only")] }),
      ),
    ).toBe("integration.errors.invalid-participants");
    expect(
      await codeOf(
        service.create(appA, {
          ...input(),
          participants: [person("x"), person("x")],
        }),
      ),
    ).toBe("integration.errors.invalid-participants");
  });
});

describe("reading calls", () => {
  test("an app reads only its own calls", async () => {
    const { service } = kit();
    const call = await service.create(appA, input());
    const id = String(call._id);
    expect(String((await service.find(appA, id))._id)).toBe(id);
    expect(await codeOf(service.find(appB, id))).toBe(
      "integration.errors.call-not-found",
    );
    expect(await codeOf(service.find(appA, "junk"))).toBe(
      "integration.errors.call-not-found",
    );
  });

  test("the list is scoped to the namespace, filtered by ref, paged", async () => {
    const { service } = kit();
    await service.create(appA, input("r1"));
    await service.create(appA, input("r2"));
    await service.create(appA, input("r3", "other"));
    await service.create(appB, input("r1"));
    const all = await service.list(appA, { namespace: "clinic", first: 1 });
    expect(all.totalCount).toBe(2);
    expect(all.edges).toHaveLength(1);
    expect(all.pageInfo.hasNextPage).toBe(true);
    const rest = await service.list(appA, {
      namespace: "clinic",
      first: 1,
      after: all.pageInfo.endCursor,
    });
    expect(rest.edges).toHaveLength(1);
    expect(
      (await service.list(appA, { namespace: "clinic", ref: "r2" })).totalCount,
    ).toBe(1);
    expect(
      await codeOf(
        service.list(appA, {
          namespace: "other",
          after: all.pageInfo.endCursor,
        }),
      ),
    ).toBe("integration.errors.invalid-cursor");
  });
});

describe("joining a call", () => {
  test("a participant publishes their own broadcast and subscribes to the others'", async () => {
    const { service, minted } = kit();
    const call = await service.create(appA, input());
    at(1000);
    const join = await service.join(appA, String(call._id), ISS, "pat");
    const room = roomOf(appA.appId, String(call._id));
    const [doc, pat, nurse] = ["doc", "pat", "nurse"].map((s) =>
      participantKey(ISS, s),
    );
    expect(join).toMatchObject({
      url: `https://relay.test/wavix/ruxia/${room}`,
      room,
      user: pat,
      peerUsers: [doc, nurse],
      token: { webtransport: "wt", websocket: "ws" },
    });
    expect(join.expiresAt.getTime()).toBe(t0.getTime() + 1000 + 60_000);
    expect(minted[0]).toMatchObject({
      sub: pat,
      room,
      pubs: [pat],
      subs: [doc, nurse],
      lim: { maxKbps: 3000 },
    });
  });

  test("join times are kept: first once, last each time; the call's first once", async () => {
    const { service } = kit();
    const call = await service.create(appA, input());
    const id = String(call._id);
    at(1000);
    await service.join(appA, id, ISS, "doc");
    at(5000);
    await service.join(appA, id, ISS, "doc");
    await service.join(appA, id, ISS, "pat");
    const read = await service.find(appA, id);
    const [doc, pat, nurse] = read.participants;
    expect(doc?.firstJoinAt?.getTime()).toBe(t0.getTime() + 1000);
    expect(doc?.lastJoinAt?.getTime()).toBe(t0.getTime() + 5000);
    expect(pat?.firstJoinAt?.getTime()).toBe(t0.getTime() + 5000);
    expect(nurse?.firstJoinAt).toBeNull();
    expect(read.firstJoinAt?.getTime()).toBe(t0.getTime() + 1000);
  });

  test("only a listed participant, of the app's own call, and never an ended one", async () => {
    const { service, minted } = kit();
    const call = await service.create(appA, input());
    const id = String(call._id);
    expect(await codeOf(service.join(appA, id, ISS, "stranger"))).toBe(
      "integration.errors.not-participant",
    );
    expect(
      await codeOf(service.join(appA, id, "https://x.example", "pat")),
    ).toBe("integration.errors.not-participant");
    expect(await codeOf(service.join(appB, id, ISS, "pat"))).toBe(
      "integration.errors.call-not-found",
    );
    expect(minted).toHaveLength(0);
    await service.end(appA, id);
    expect(await codeOf(service.join(appA, id, ISS, "pat"))).toBe(
      "integration.errors.call-ended",
    );
    expect(minted).toHaveLength(0);
  });

  test("without a relay, joining is unavailable and leaves no join time", async () => {
    const { service } = kit({ down: true });
    const call = await service.create(appA, input());
    expect(await codeOf(service.join(appA, String(call._id), ISS, "pat"))).toBe(
      "integration.errors.calls-unavailable",
    );
    const read = await service.find(appA, String(call._id));
    expect(read.firstJoinAt).toBeNull();
  });

  test("with no wavix configured at all it is unavailable too", async () => {
    const service = new IntegrationCallsService({
      mongo: appMongo,
      wavix: noWavix,
      events: noWebhookEvents,
      ...quietLive,
      now,
    });
    const call = await service.create(appA, input());
    expect(await codeOf(service.join(appA, String(call._id), ISS, "pat"))).toBe(
      "integration.errors.calls-unavailable",
    );
  });
});

describe("ending a call", () => {
  test("it ends once, keeps its first end, and records the duration's bounds", async () => {
    const { service } = kit();
    const call = await service.create(appA, input());
    const id = String(call._id);
    at(1000);
    await service.join(appA, id, ISS, "doc");
    at(61_000);
    const ended = await service.end(appA, id);
    expect(ended).toMatchObject({ state: "ENDED", endReason: "REQUESTED" });
    expect(ended.endedAt?.getTime()).toBe(t0.getTime() + 61_000);
    at(90_000);
    const again = await service.end(appA, id);
    expect(again.endedAt?.getTime()).toBe(t0.getTime() + 61_000);
    expect(await codeOf(service.end(appB, id))).toBe(
      "integration.errors.call-not-found",
    );
  });
});

describe("expiry", () => {
  test("a call with no join for a day reads as ended (EXPIRED); a join renews it", async () => {
    const { service } = kit();
    const idle = String((await service.create(appA, input("idle")))._id);
    const used = String((await service.create(appA, input("used")))._id);
    at(EXPIRE_AFTER_MS - 1000);
    await service.join(appA, used, ISS, "doc");
    at(EXPIRE_AFTER_MS + 1000);
    expect(await service.find(appA, idle)).toMatchObject({
      state: "ENDED",
      endReason: "EXPIRED",
    });
    expect((await service.find(appA, used)).state).toBe("OPEN");
    expect(await codeOf(service.join(appA, idle, ISS, "doc"))).toBe(
      "integration.errors.call-ended",
    );
  });

  test("the sweep ends the stale open calls across apps, once", async () => {
    const { service } = kit();
    const a = String((await service.create(appA, input("a")))._id);
    const b = String((await service.create(appB, input("b")))._id);
    const sweep = new IntegrationCallsSweep({
      mongo: appMongo,
      events: noWebhookEvents,
      live: quietLive.live,
      now,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    });
    at(EXPIRE_AFTER_MS - 1);
    expect(await sweep.tick()).toBe(0);
    at(EXPIRE_AFTER_MS + 1);
    expect(await sweep.tick()).toBeGreaterThanOrEqual(2);
    expect(await sweep.tick()).toBe(0);
    for (const [app, id] of [
      [appA, a],
      [appB, b],
    ] as const) {
      expect(await service.find(app, id)).toMatchObject({
        state: "ENDED",
        endReason: "EXPIRED",
      });
    }
  });
});
