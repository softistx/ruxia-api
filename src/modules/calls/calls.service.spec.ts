import { afterAll, describe, expect, test } from "bun:test";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { Throttled } from "../../limits/ports";
import type { NoticeEvent, NoticeWithdrawal } from "../notifications";
import { type DirectEvent, localDirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import {
  noWavix,
  type WavixPorts,
  WavixUnavailable,
} from "../voice/voice.wavix";
import { CallsPurge } from "./calls.purge";
import { RING_SECONDS } from "./calls.rules";
import { CallsService } from "./calls.service";
import type { CallSummaryJob } from "./calls.summary.service";
import { CallsSweep } from "./calls.sweep";

const noPosts = { forget: async () => {}, unsummarize: async () => {} };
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

function kit(
  options: { down?: boolean; blocked?: boolean; limited?: boolean } = {},
) {
  const events = localDirectEvents();
  const notices: NoticeEvent[] = [];
  const withdrawn: NoticeWithdrawal[] = [];
  const minted: Record<string, unknown>[] = [];
  const summarised: CallSummaryJob[] = [];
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
  const ports = {
    mongo: appMongo,
    wavix,
    graph,
    events,
    notices: {
      publish: async (event: NoticeEvent) => {
        notices.push(event);
      },
      withdraw: async (notice: NoticeWithdrawal) => {
        withdrawn.push(notice);
      },
    },
    limit: () => async () => {
      if (options.limited) throw new Throttled("call-starts", 30);
    },
    summaries: {
      enqueue: async (job: CallSummaryJob) => {
        summarised.push(job);
      },
    },
    now,
  };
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
  return { as, minted, events, ports, heard, notices, withdrawn, summarised };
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
    expect(join.screenUser).toBe(`u-${a}-screen`);
    expect(join.peerScreenUser).toBe(`u-${b}-screen`);
    expect(join.token).toEqual({ webtransport: "wt", websocket: "ws" });
    expect(minted[0]).toMatchObject({
      sub: `u-${a}`,
      pubs: [`u-${a}`, `u-${a}-screen`],
      subs: [`u-${b}`, `u-${b}-screen`, "agent"],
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

  test("a call that was transcribed is queued for its summary", async () => {
    at(0);
    const { as, summarised } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const silent = String((await as(a).start(b, "AUDIO")).call._id);
    await as(b).answer(silent);
    await as(a).end(silent);
    const heard = String((await as(a).start(b, "AUDIO")).call._id);
    await as(b).answer(heard);
    await appMongo.db.calls.raw.updateOne(
      { callerId: a, state: "ACTIVE" },
      { $set: { transcriptSentences: 2 } },
    );
    await as(b).end(heard);
    expect(summarised).toEqual([{ callId: heard, callType: "CALL" }]);
  });

  test("one screen share at a time, replaced on demand, gone with the call", async () => {
    at(0);
    const { as, heard } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const id = String((await as(a).start(b, "VIDEO")).call._id);
    expect(await code(as(a).startShare(id, false))).toBe(
      "calls.errors.not-active",
    );
    await as(b).answer(id);
    const listening = heard(b);
    expect(await as(a).startShare(id, false)).toMatchObject({
      sharerId: a,
      sharingSince: now(),
    });
    expect((await as(a).startShare(id, false)).sharerId).toBe(a);
    expect(await code(as(b).startShare(id, false))).toBe(
      "calls.errors.share-taken",
    );
    expect((await as(b).stopShare(id)).sharerId).toBe(a);
    expect((await as(b).startShare(id, true)).sharerId).toBe(b);
    expect((await as(b).stopShare(id)).sharerId ?? null).toBeNull();
    await as(a).startShare(id, false);
    const over = await as(b).end(id);
    expect(over.sharerId ?? null).toBeNull();
    expect(over.sharingSince ?? null).toBeNull();
    expect(await code(as(a).startShare(id, false))).toBe("calls.errors.ended");
    await Bun.sleep(5);
    listening.stop();
    expect(
      listening.seen.filter((e) => e.change === "share").map((e) => e.memberId),
    ).toEqual([a, b, b, a]);
  });

  test("a party in a group call is busy", async () => {
    at(0);
    const { as } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const room = await appMongo.db.callRooms.create({
      conversationId: crypto.randomUUID(),
      kind: "AUDIO",
      startedBy: b,
      present: [b],
    });
    expect(await code(as(a).start(b, "AUDIO"))).toBe("calls.errors.busy");
    await appMongo.db.callRooms.raw.deleteOne({ _id: room._id });
    expect((await as(a).start(b, "AUDIO")).call.state).toBe("RINGING");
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

  test("the callee gets a call-incoming notice, then call-missed when it is cancelled", async () => {
    at(0);
    const { as, notices } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const id = String((await as(a).start(b, "VIDEO")).call._id);
    expect(notices).toEqual([
      { type: "call-incoming", to: b, from: a, callId: id, kind: "VIDEO" },
    ]);
    await as(a).end(id);
    expect(notices.at(-1)).toEqual({
      type: "call-missed",
      to: b,
      from: a,
      callId: id,
      kind: "VIDEO",
    });
    const second = String((await as(a).start(b, "AUDIO")).call._id);
    await as(b).decline(second);
    expect(notices.filter((n) => n.type === "call-missed")).toHaveLength(1);
  });

  test("a missed call (read or swept) notices the callee once", async () => {
    at(0);
    const { as, ports, notices } = kit();
    const [a, b, c] = [member(), member(), member()];
    await friends(a, b);
    await friends(c, b);
    const lazy = String((await as(a).start(b, "AUDIO")).call._id);
    at(RING_SECONDS + 1);
    await as(a).find(lazy);
    await as(a).find(lazy);
    expect(notices.filter((n) => n.type === "call-missed")).toEqual([
      { type: "call-missed", to: b, from: a, callId: lazy, kind: "AUDIO" },
    ]);
    at(100);
    const swept = String((await as(c).start(b, "VIDEO")).call._id);
    at(100 + RING_SECONDS + 1);
    await new CallsSweep({
      ...ports,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    }).tick();
    expect(notices.at(-1)).toEqual({
      type: "call-missed",
      to: b,
      from: c,
      callId: swept,
      kind: "VIDEO",
    });
  });

  test("a call that stops ringing withdraws its call-incoming notice, whatever ended the ring", async () => {
    at(0);
    const { as, ports, withdrawn } = kit();
    const [a, b] = [member(), member()];
    await friends(a, b);
    const incoming = (callId: string): NoticeWithdrawal => ({
      type: "call-incoming",
      to: b,
      callId,
    });
    const answered = String((await as(a).start(b, "AUDIO")).call._id);
    expect(withdrawn).toEqual([]);
    await as(b).answer(answered);
    expect(withdrawn).toEqual([incoming(answered)]);
    await as(a).end(answered);
    expect(withdrawn).toHaveLength(1);
    const declined = String((await as(a).start(b, "AUDIO")).call._id);
    await as(b).decline(declined);
    const cancelled = String((await as(a).start(b, "AUDIO")).call._id);
    await as(a).end(cancelled);
    const missed = String((await as(a).start(b, "AUDIO")).call._id);
    at(RING_SECONDS + 1);
    await new CallsSweep({
      ...ports,
      ticker: () => () => {},
      intervalMs: 1,
      log: () => {},
    }).tick();
    await as(a).find(missed);
    expect(withdrawn).toEqual([
      incoming(answered),
      incoming(declined),
      incoming(cancelled),
      incoming(missed),
    ]);
  });

  test("a start past the limit is refused 429 before anything is written", async () => {
    at(0);
    const { as, notices } = kit({ limited: true });
    const [a, b] = [member(), member()];
    await friends(a, b);
    expect(await code(as(a).start(b, "AUDIO"))).toBe(
      "calls.errors.too-many-starts",
    );
    expect(await as(a).active()).toBeNull();
    expect(notices).toEqual([]);
  });

  test("the history lists the viewer's calls newest first, both sides, in pages", async () => {
    const { as } = kit();
    const [a, b, c] = [member(), member(), member()];
    await friends(a, b);
    await friends(c, a);
    at(0);
    const first = String((await as(a).start(b, "AUDIO")).call._id);
    await as(b).answer(first);
    at(90);
    await as(a).end(first);
    at(100);
    const second = String((await as(c).start(a, "VIDEO")).call._id);
    at(100 + RING_SECONDS + 1);
    const page = await as(a).history({ first: 1 });
    expect(page.totalCount).toBe(2);
    expect(page.edges.map((e) => String(e.node._id))).toEqual([second]);
    expect(page.edges[0]?.node.state).toBe("MISSED");
    expect(page.pageInfo.hasNextPage).toBe(true);
    const next = await as(a).history({
      first: 1,
      after: page.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => String(e.node._id))).toEqual([first]);
    expect(next.edges[0]?.node).toMatchObject({ state: "ENDED" });
    expect(next.pageInfo.hasNextPage).toBe(false);
    expect((await as(b).history({})).totalCount).toBe(1);
    expect(
      await code(
        as(b)
          .history({ after: page.pageInfo.endCursor })
          .then(() => 1),
      ),
    ).toBe("calls.errors.invalid-cursor");
  });

  test("the purge removes both sides of a member's calls, and only theirs", async () => {
    at(0);
    const { as } = kit();
    const [a, b, c, d] = [member(), member(), member(), member()];
    await friends(a, b);
    await friends(c, d);
    await as(a).start(b, "AUDIO");
    await as(c).start(d, "AUDIO");
    expect(await new CallsPurge(appMongo, noPosts).ofMember(a)).toBe(1);
    expect((await as(a).history({})).totalCount).toBe(0);
    expect((await as(b).history({})).totalCount).toBe(0);
    expect((await as(d).history({})).totalCount).toBe(1);
  });
});
