import { afterAll, describe, expect, test } from "bun:test";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { type DirectEvent, localDirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import {
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "../voice/voice.wavix";
import { RING_SECONDS } from "./calls.rules";
import { CallsService } from "./calls.service";
import { CallsSweep } from "./calls.sweep";

const t0 = new Date();
let clock = t0;
const now = () => clock;
const at = (seconds: number) => {
  clock = new Date(t0.getTime() + seconds * 1000);
};
const made: string[] = [];
const member = () => {
  const id = crypto.randomUUID();
  made.push(id);
  return id;
};
afterAll(async () => {
  await appMongo.db.calls.raw.deleteMany({
    $or: [{ callerId: { $in: made } }, { calleeId: { $in: made } }],
  });
  await appMongo.db.friendships.raw.deleteMany({
    requesterId: { $in: made },
  });
});

function kit(options: { down?: boolean; blocked?: boolean } = {}) {
  const events = localDirectEvents();
  const minted: Record<string, unknown>[] = [];
  const wavix: WavixPorts = {
    ...noWavix,
    minter: {
      mint: async () => "agent",
      mintForTransports: async (input) => {
        if (options.down) throw new WavixUnavailable("down");
        minted.push(input as unknown as Record<string, unknown>);
        return { webtransport: "wt", websocket: "ws" };
      },
    },
    relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
  };
  const graph = {
    blocked: async () => options.blocked === true,
    cards: async (_viewer: string, ids: readonly string[]) =>
      ids.map((memberId) => ({
        memberId,
        handle: null,
        name: "Friend",
        bio: "",
        pictureUrl: null,
        relationship: "FRIEND" as const,
        requestId: null,
        handleChangeableAt: null,
      })),
  };
  const ports = { mongo: appMongo, wavix, graph, events, now };
  const as = (id: string) =>
    new CallsService(ports, { id, locale: "fr" } as Viewer);
  const heard = (id: string) => {
    const seen: DirectEvent[] = [];
    const stop = new AbortController();
    void (async () => {
      for await (const event of events.subscribe(id, stop.signal))
        seen.push(event);
    })();
    return { seen, stop: () => stop.abort() };
  };
  return { as, minted, events, ports, heard };
}

async function friends(a: string, b: string) {
  await appMongo.as(a).db.friendships.create({
    _id: pairKey(a, b),
    requesterId: a,
    addresseeId: b,
    status: "ACCEPTED",
  });
}

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "none",
    (error) => (error as { extensions: { code: string } }).extensions.code,
  );

describe("CallsService", () => {
  test("a friend is rung: tokens for the caller, both told", async () => {
    at(0);
    const { as, minted, heard } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const listening = heard(b);
    const join = await as(a).start(b, "VIDEO");
    expect(join.call).toMatchObject({ state: "RINGING", kind: "VIDEO" });
    expect(join.room).toBe(`c-${join.call._id}`);
    expect(join.user).toBe(`u-${a}`);
    expect(join.peerUser).toBe(`u-${b}`);
    expect(join.token).toEqual({ webtransport: "wt", websocket: "ws" });
    expect(minted[0]).toMatchObject({
      sub: `u-${a}`,
      pubs: [`u-${a}`],
      subs: [`u-${b}`],
      lim: { maxKbps: 2000 },
    });
    await Bun.sleep(5);
    listening.stop();
    expect(listening.seen[0]).toMatchObject({
      type: "call",
      change: "ringing",
      callId: String(join.call._id),
    });
  });

  test("a stranger, a blocked friend and oneself are not found", async () => {
    at(0);
    const [a, b] = [member(), member()];
    expect(await code(kit().as(a).start(b, "AUDIO"))).toBe(
      "calls.errors.not-found",
    );
    await friends(a, b);
    expect(await code(kit({ blocked: true }).as(a).start(b, "AUDIO"))).toBe(
      "calls.errors.not-found",
    );
    expect(await code(kit().as(a).start(a, "AUDIO"))).toBe(
      "calls.errors.not-found",
    );
  });

  test("a party in a call is busy, then free once it is over", async () => {
    at(0);
    const { as } = kit();
    const [a, b, c] = [member(), member(), member()];
    await friends(a, b);
    await friends(c, b);
    const join = await as(a).start(b, "AUDIO");
    expect(await code(as(c).start(b, "AUDIO"))).toBe("calls.errors.busy");
    expect(await code(as(a).start(b, "AUDIO"))).toBe("calls.errors.busy");
    await as(a).end(String(join.call._id));
    expect((await as(c).start(b, "AUDIO")).call.state).toBe("RINGING");
  });

  test("answer: callee only, ringing only, then active and reconnectable", async () => {
    at(0);
    const { as } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const id = String((await as(a).start(b, "AUDIO")).call._id);
    expect(await code(as(a).answer(id))).toBe("calls.errors.not-found");
    const join = await as(b).answer(id);
    expect(join.call).toMatchObject({ state: "ACTIVE" });
    expect(join.user).toBe(`u-${b}`);
    expect(join.peer.memberId).toBe(a);
    expect(await code(as(b).answer(id))).toBe("calls.errors.not-ringing");
    expect((await as(a).token(id)).room).toBe(`c-${id}`);
    expect((await as(a).active())?.state).toBe("ACTIVE");
    const ended = await as(a).end(id);
    expect(ended).toMatchObject({ state: "ENDED", endReason: "HANGUP" });
    expect(await code(as(a).token(id))).toBe("calls.errors.ended");
    expect(await as(a).active()).toBeNull();
  });

  test("decline, cancel and the callee's end of a ringing call", async () => {
    at(0);
    const { as } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    let id = String((await as(a).start(b, "AUDIO")).call._id);
    expect(await code(as(a).decline(id))).toBe("calls.errors.not-found");
    expect(await as(b).decline(id)).toMatchObject({
      state: "DECLINED",
      endReason: "DECLINED",
    });
    id = String((await as(a).start(b, "AUDIO")).call._id);
    expect(await code(as(b).token(id))).toBe("calls.errors.not-active");
    expect(await as(a).end(id)).toMatchObject({
      state: "CANCELLED",
      endReason: "CANCELLED",
    });
    id = String((await as(a).start(b, "AUDIO")).call._id);
    expect((await as(b).end(id)).state).toBe("DECLINED");
    expect((await as(b).end(id)).state).toBe("DECLINED");
  });

  test("a call nobody answers in 30 seconds reads MISSED, both told", async () => {
    at(0);
    const { as, heard } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const id = String((await as(a).start(b, "AUDIO")).call._id);
    const listening = heard(a);
    at(RING_SECONDS + 1);
    expect(await as(b).find(id)).toMatchObject({
      state: "MISSED",
      endReason: "MISSED",
    });
    expect(await code(as(b).answer(id))).toBe("calls.errors.not-ringing");
    await Bun.sleep(5);
    listening.stop();
    expect(listening.seen.map((e) => e.change)).toEqual(["missed"]);
  });

  test("the sweep misses stale ringing calls", async () => {
    at(0);
    const { as, ports } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const id = String((await as(a).start(b, "AUDIO")).call._id);
    const sweep = new CallsSweep({
      ...ports,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    });
    at(10);
    const before = await sweep.tick();
    at(RING_SECONDS + 5);
    const after = await sweep.tick();
    expect(after - before).toBeGreaterThanOrEqual(1);
    expect((await appMongo.db.calls.findById(id))?.state).toBe("MISSED");
  });

  test("without a relay the call is not made", async () => {
    at(0);
    const { as } = kit({ down: true });
    const [a, b] = [member(), member()];
    await friends(a, b);
    expect(await code(as(a).start(b, "AUDIO"))).toBe(
      "calls.errors.unavailable",
    );
    expect(await as(a).active()).toBeNull();
  });

  test("an unknown or malformed id is not found", async () => {
    const { as } = kit();
    expect(await code(as(member()).find("nope"))).toBe(
      "calls.errors.not-found",
    );
  });
});
