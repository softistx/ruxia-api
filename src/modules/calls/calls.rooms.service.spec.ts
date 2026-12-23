import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { codeOf, roomsKit } from "~/call-rooms";
import { appMongo } from "../../config/db";

const kit = roomsKit();
const { as, at, member, group, channel } = kit;
afterAll(kit.cleanUp);

const people = (count: number) => Array.from({ length: count }, member);

describe("CallRoomsService", () => {
  test("starting is idempotent: the next member joins the open room", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a, b]);
    const listening = kit.heard(b);
    const first = await as(a).start(g, "VIDEO");
    const second = await as(b).start(g, "AUDIO");
    const id = String(first.room._id);
    expect(String(second.room._id)).toBe(id);
    expect(first.relayRoom).toBe(`r-${id}`);
    expect(first.user).toBe(`u-${a}`);
    expect(first.screenUser).toBe(`u-${a}-screen`);
    expect(second.room.present).toEqual([a, b]);
    expect(second.room.attendees.map((x) => x.memberId)).toEqual([a, b]);
    expect(kit.minted.at(-1)).toMatchObject({
      sub: `u-${b}`,
      pubs: [`u-${b}`, `u-${b}-screen`],
      subs: ["*"],
      lim: { maxKbps: 1000 },
    });
    await Bun.sleep(5);
    listening.stop();
    expect(listening.seen.map((e) => [e.type, e.change, e.memberId])).toEqual([
      ["room", "started", a],
      ["room", "joined", b],
    ]);
  });

  test("two members starting at once get one room", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a, b]);
    const [x, y] = await Promise.all([
      as(a).start(g, "AUDIO"),
      as(b).start(g, "AUDIO"),
    ]);
    expect(String(x.room._id)).toBe(String(y.room._id));
    expect(await appMongo.db.callRooms.count({ conversationId: g })).toBe(1);
  });

  test("the ninth is refused; whoever is in gets fresh tokens", async () => {
    at(0);
    const all = people(9);
    const g = await group(all);
    const id = String((await as(all[0] as string).start(g, "AUDIO")).room._id);
    for (const one of all.slice(1, 8)) await as(one).join(id);
    expect(await codeOf(as(all[8] as string).join(id))).toBe(
      "calls.errors.room-full",
    );
    const again = await as(all[3] as string).join(id);
    expect(again.room.present).toHaveLength(8);
  });

  test("a room that was transcribed is queued for its summary", async () => {
    at(0);
    const [a] = people(1) as [string];
    const g = await group([a]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await appMongo.db.callRooms.raw.updateOne(
      { conversationId: g },
      { $set: { transcriptSentences: 1 } },
    );
    await as(a).leave(id);
    expect(kit.summarised).toContainEqual({ callId: id, callType: "ROOM" });
  });

  test("the last one out ends the room, leaving twice is fine", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a, b]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await as(b).join(id);
    expect((await as(a).leave(id)).state).toBe("OPEN");
    expect((await as(a).leave(id)).state).toBe("OPEN");
    const over = await as(b).leave(id);
    expect(over).toMatchObject({ state: "ENDED", endReason: "EMPTY" });
    expect(await codeOf(as(a).join(id))).toBe("calls.errors.ended");
    expect(await codeOf(as(a).ping(id))).toBe("calls.errors.ended");
    expect(await as(a).openOf(g)).toBeNull();
    const page = await as(a).history(g, {});
    expect(page.totalCount).toBe(1);
  });

  test("moderation is the admins' only, never on oneself", async () => {
    at(0);
    const [a, b, c] = people(3) as [string, string, string];
    const g = await group([a, b, c]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await as(b).join(id);
    for (const refused of [
      () => as(b).mute(id, a),
      () => as(b).remove(id, a),
      () => as(b).end(id),
      () => as(a).mute(id, a),
    ]) {
      expect(await codeOf(refused())).toBe("calls.errors.not-moderator");
    }
    expect(await codeOf(as(a).mute(id, c))).toBe(
      "calls.errors.not-participant",
    );
    const listening = kit.heard(b);
    await as(a).mute(id, b);
    await Bun.sleep(5);
    listening.stop();
    expect(listening.seen[0]).toMatchObject({ change: "muted", memberId: b });
  });

  test("a removed member's session closes and they cannot come back", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a, b]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await as(b).join(id);
    const room = await as(a).remove(id, b);
    expect(room.present).toEqual([a]);
    expect(kit.closed.at(-1)).toEqual({
      room: `r-${id}`,
      participant: `u-${b}`,
    });
    expect(await codeOf(as(b).join(id))).toBe("calls.errors.removed");
    expect(await codeOf(as(b).start(g, "AUDIO"))).toBe("calls.errors.removed");
    expect(await codeOf(as(b).ping(id))).toBe("calls.errors.removed");
    const ended = await as(a).end(id);
    expect(ended).toMatchObject({ state: "ENDED", endReason: "ENDED_FOR_ALL" });
  });

  test("a channel's moderator moderates, not against the owner", async () => {
    at(0);
    const [owner, moderator, other] = people(3) as [string, string, string];
    const { id: c, cercleId } = await channel([owner, moderator, other]);
    const first = await as(owner).start(c, "AUDIO");
    expect(first.room.cercleId).toBe(cercleId);
    const id = String(first.room._id);
    await as(other).join(id);
    expect(await codeOf(as(moderator).remove(id, owner))).toBe(
      "calls.errors.not-moderator",
    );
    expect(await as(moderator).canModerate(first.room)).toBe(true);
    expect(await as(other).canModerate(first.room)).toBe(false);
    expect((await as(moderator).remove(id, other)).present).toEqual([owner]);
  });

  test("one screen share at a time; a moderator stops anyone's", async () => {
    at(0);
    const [a, b, c] = people(3) as [string, string, string];
    const g = await group([a, b, c]);
    const id = String((await as(a).start(g, "VIDEO")).room._id);
    expect(await codeOf(as(b).startShare(id, false))).toBe(
      "calls.errors.not-participant",
    );
    await as(b).join(id);
    await as(c).join(id);
    const listening = kit.heard(a);
    expect(await as(b).startShare(id, false)).toMatchObject({
      sharerId: b,
      sharingSince: expect.any(Date),
    });
    expect((await as(b).startShare(id, false)).sharerId).toBe(b);
    expect(await codeOf(as(c).startShare(id, false))).toBe(
      "calls.errors.share-taken",
    );
    expect(await codeOf(as(c).stopShare(id))).toBe(
      "calls.errors.not-moderator",
    );
    expect((await as(c).startShare(id, true)).sharerId).toBe(c);
    expect((await as(a).stopShare(id)).sharerId ?? null).toBeNull();
    expect((await as(b).stopShare(id)).sharerId ?? null).toBeNull();
    await Bun.sleep(5);
    listening.stop();
    expect(
      listening.seen.filter((e) => e.change === "share").map((e) => e.memberId),
    ).toEqual([b, c, a]);
  });

  test("a share ends when its sharer leaves, is removed or the room ends", async () => {
    at(0);
    const [a, b, c] = people(3) as [string, string, string];
    const g = await group([a, b, c]);
    const id = String((await as(a).start(g, "VIDEO")).room._id);
    await as(b).join(id);
    await as(c).join(id);
    await as(b).startShare(id, false);
    // Another leaving keeps it.
    expect((await as(c).leave(id)).sharerId).toBe(b);
    const left = await as(b).leave(id);
    expect(left.sharerId ?? null).toBeNull();
    expect(left.sharingSince ?? null).toBeNull();
    await as(c).join(id);
    await as(c).startShare(id, false);
    const removed = await as(a).remove(id, c);
    expect(removed.sharerId ?? null).toBeNull();
    expect(removed.removedIds).toEqual([c]);
    await as(a).startShare(id, false);
    const over = await as(a).end(id);
    expect(over.sharerId ?? null).toBeNull();
    expect(await codeOf(as(a).startShare(id, false))).toBe(
      "calls.errors.ended",
    );
    expect((await as(a).stopShare(id)).state).toBe("ENDED");
  });

  test("a stranger and a closed Cercle find nothing", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    expect(await codeOf(as(b).start(g, "AUDIO"))).toBe(
      "social.errors.not-found",
    );
    expect(await codeOf(as(b).join(id))).toBe("calls.errors.not-found");
    expect(await codeOf(as(a).join("nope"))).toBe("calls.errors.not-found");
    const { id: c, cercleId } = await channel([b]);
    const theirs = String((await as(b).start(c, "AUDIO")).room._id);
    await appMongo.db.cercles.raw.updateOne(
      { _id: cercleId },
      { $set: { closedAt: new Date() } },
    );
    expect(await codeOf(as(b).join(theirs))).toBe("calls.errors.not-found");
  });

  test("a live 1:1 call refuses a room", async () => {
    at(0);
    const [a, b] = people(2) as [string, string];
    const g = await group([a, b]);
    const open = String((await as(b).start(g, "AUDIO")).room._id);
    const call = await appMongo.as(a).db.calls.create({
      callerId: a,
      calleeId: member(),
      kind: "AUDIO",
    });
    expect(await codeOf(as(a).join(open))).toBe("calls.errors.busy");
    await appMongo.db.calls.raw.deleteOne({ _id: call._id });
    expect((await as(a).join(open)).room.present).toContain(a);
  });

  test("no tokens: the started room is ended and nobody is told of it", async () => {
    at(0);
    const [a] = people(1) as [string];
    const g = await group([a]);
    kit.flags.down = true;
    expect(await codeOf(as(a).start(g, "AUDIO"))).toBe(
      "calls.errors.unavailable",
    );
    kit.flags.down = false;
    expect(await as(a).openOf(g)).toBeNull();
    kit.flags.limited = true;
    expect(await codeOf(as(a).start(g, "AUDIO"))).toBe(
      "calls.errors.too-many-starts",
    );
    kit.flags.limited = false;
  });

  test("a quiet notice to the others, withdrawn when the room ends", async () => {
    at(0);
    const [a, b, muted] = people(3) as [string, string, string];
    const g = await group([a, b, muted], [muted]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await kit.work.settled();
    expect(kit.notices.filter((n) => n.type === "group-call")).toContainEqual({
      type: "group-call",
      to: b,
      from: a,
      conversationId: g,
      cercleId: null,
      callId: id,
    });
    const told = kit.notices.filter(
      (n) => n.type === "group-call" && n.callId === id,
    );
    expect(told.map((n) => n.to)).toEqual([b]);
    await as(a).end(id);
    expect(kit.withdrawn).toContainEqual({
      type: "group-call",
      to: b,
      conversationId: g,
      cercleId: null,
    });
  });
});

describe("CallRoomsService.shownIn", () => {
  test("reads the open rooms of many conversations at once", async () => {
    at(0);
    const [a] = people(1) as [string];
    const [open, quiet, over] = [
      await group([a]),
      await group([a]),
      await group([a]),
    ];
    const id = String((await as(a).start(open, "AUDIO")).room._id);
    await as(a).leave(String((await as(a).start(over, "AUDIO")).room._id));
    const service = as(a);
    const reads = spyOn(appMongo.db.callRooms, "findMany");
    const shown = await Promise.all(
      [open, quiet, over, open].map((g) => service.shownIn(g)),
    );
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
    expect(shown.map((room) => room && String(room._id))).toEqual([
      id,
      null,
      null,
      id,
    ]);
  });
});
