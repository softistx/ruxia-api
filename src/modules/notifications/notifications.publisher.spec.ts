import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { SPEC_ISS, testNotify } from "~/notify";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { appMongo, databaseOf } from "../../config/db";
import { NoticePublisher } from "./notifications.publisher";

const kit = authApp();
const db = databaseOf(appMongo);
const clock = new Date();
const logs: string[] = [];

afterAll(async () => {
  await clearSocial();
  await db.collection("notifyNotices").deleteMany({});
});

function publisher(notify = testNotify().notify) {
  return new NoticePublisher(
    { notify, mongo: appMongo, db },
    { iss: SPEC_ISS, now: () => clock, log: (m) => logs.push(m) },
  );
}

const noticesOf = (sub: string) =>
  db.collection("notifyNotices").find({ iss: SPEC_ISS, sub }).toArray();

async function friends() {
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle() });
  const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
  const conv = await (async () => {
    const handle = uniqueHandle();
    await bob.profiles.set(handle, null);
    await ada.friends.request(handle);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    return ada.direct.open(bob.id);
  })();
  return { ada, bob, conv };
}

describe("NoticePublisher", () => {
  test("a friend request makes a notice naming the sender", async () => {
    const { ada, bob } = await friends();
    await publisher().publish({
      type: "friend-request",
      to: bob.id,
      from: ada.id,
    });
    const [row] = await noticesOf(bob.id);
    expect(row?.["type"]).toBe("friend-request");
    expect(row?.["data"]).toMatchObject({ fromId: ada.id });
  });

  test("nothing for oneself", async () => {
    const { ada } = await friends();
    await publisher().publish({
      type: "friend-accepted",
      to: ada.id,
      from: ada.id,
    });
    expect(await noticesOf(ada.id)).toHaveLength(0);
  });

  test("a direct message to an away member makes one notice per thread", async () => {
    const { ada, bob, conv } = await friends();
    const event = {
      type: "direct-message",
      to: bob.id,
      from: ada.id,
      conversationId: conv.id,
    } as const;
    const p = publisher();
    await p.publish(event);
    await p.publish(event);
    expect(await noticesOf(bob.id)).toHaveLength(1);
  });

  test("a member who is online gets no direct-message notice", async () => {
    const { ada, bob, conv } = await friends();
    await appMongo.db.presenceSettings.upsert(
      { _id: bob.id },
      { lastSeenAt: clock },
    );
    await publisher().publish({
      type: "direct-message",
      to: bob.id,
      from: ada.id,
      conversationId: conv.id,
    });
    expect(await noticesOf(bob.id)).toHaveLength(0);
  });

  test("a muted thread makes no notice", async () => {
    const { ada, bob, conv } = await friends();
    await bob.direct.mute(conv.id, true);
    await publisher().publish({
      type: "direct-message",
      to: bob.id,
      from: ada.id,
      conversationId: conv.id,
    });
    expect(await noticesOf(bob.id)).toHaveLength(0);
  });

  test("a group call's notice is withdrawn when its room ends", async () => {
    const { ada, bob } = await friends();
    const p = publisher();
    await p.publish({
      type: "group-call",
      to: bob.id,
      from: ada.id,
      conversationId: "chan-1",
      cercleId: "club-1",
      callId: "room-1",
    });
    expect((await noticesOf(bob.id)).map((n) => n["ref"])).toContain(
      "club-1/chan-1",
    );
    await p.withdraw({
      type: "group-call",
      to: bob.id,
      conversationId: "chan-1",
      cercleId: "club-1",
    });
    expect((await noticesOf(bob.id)).map((n) => n["ref"])).not.toContain(
      "club-1/chan-1",
    );
  });

  test("withdrawing a call's incoming notice removes it, and only it", async () => {
    const { ada, bob } = await friends();
    const p = publisher();
    const call = (type: "call-incoming" | "call-missed", callId: string) =>
      p.publish({ type, to: bob.id, from: ada.id, callId, kind: "AUDIO" });
    await call("call-incoming", "call-1");
    await call("call-incoming", "call-2");
    await p.withdraw({ type: "call-incoming", to: bob.id, callId: "call-1" });
    await call("call-missed", "call-1");
    const rows = await noticesOf(bob.id);
    expect(rows.map((row) => [row["type"], row["ref"]])).toEqual([
      ["call-incoming", "call-2"],
      ["call-missed", "call-1"],
    ]);
  });

  test("a failing withdrawal is logged and never thrown", async () => {
    const failing = new NoticePublisher(
      { notify: testNotify().notify, mongo: appMongo, db: null as never },
      { iss: SPEC_ISS, now: () => clock, log: (m) => logs.push(m) },
    );
    await failing.withdraw({ type: "call-incoming", to: "x", callId: "c" });
    expect(logs.some((l) => l.includes("call-incoming not withdrawn"))).toBe(
      true,
    );
  });

  test("a failing notify is logged and never thrown", async () => {
    const { ada, bob } = await friends();
    const failing = publisher({
      notify: async () => {
        throw new Error("boom");
      },
    } as never);
    await failing.publish({ type: "friend-request", to: bob.id, from: ada.id });
    expect(logs.some((l) => l.includes("friend-request not sent"))).toBe(true);
  });
});
