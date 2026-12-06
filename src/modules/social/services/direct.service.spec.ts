import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { type DirectEvent, localDirectEvents } from "../direct.events";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

// Two friends who hear each other's events.
async function friends() {
  const events = localDirectEvents();
  const ada = await personOf(kit, {
    name: "Ada",
    handle: uniqueHandle(),
    events,
    now,
  });
  const bobHandle = uniqueHandle();
  const bob = await personOf(kit, {
    name: "Bob",
    handle: bobHandle,
    events,
    now,
  });
  await ada.friends.request(bobHandle);
  const [request] = await bob.friends.requests("INCOMING");
  await bob.friends.respond(request?.id ?? "", true);
  const conv = await ada.direct.open(bob.id);
  return { ada, bob, conv, events };
}

// Collects what a member's stream carries until `stop`.
function listen(
  events: ReturnType<typeof localDirectEvents>,
  memberId: string,
) {
  const abort = new AbortController();
  const got: DirectEvent[] = [];
  const done = (async () => {
    for await (const e of events.subscribe(memberId, abort.signal)) got.push(e);
  })();
  return {
    got,
    async stop() {
      await Bun.sleep(5);
      abort.abort();
      await done;
      return got;
    },
  };
}

describe("DirectService", () => {
  test("only friends open a conversation; it is one for the pair", async () => {
    const stranger = await personOf(kit, {
      name: "Eve",
      handle: uniqueHandle(),
    });
    const { ada, bob, conv } = await friends();
    await expect(ada.direct.open(stranger.id)).rejects.toMatchObject(
      refused("social.errors.not-friends"),
    );
    expect((await bob.direct.open(ada.id)).id).toBe(conv.id);
  });

  test("a blocked pair cannot send", async () => {
    const { ada, bob, conv } = await friends();
    await ada.direct.send({ conversationId: conv.id, body: "salut" });
    await bob.blocks.block(ada.id);
    await expect(
      ada.direct.send({ conversationId: conv.id, body: "encore" }),
    ).rejects.toBeDefined();
  });

  test("sends text, stores it sealed, and the other reads it", async () => {
    const { ada, bob, conv } = await friends();
    const sent = await ada.direct.send({
      conversationId: conv.id,
      body: "  Bonjour  ",
    });
    expect(sent.text).toBe("Bonjour");
    expect(sent.mine).toBe(true);
    const raw = await (
      await import("../../../config/db")
    ).appMongo.db.directMessages.raw.findOne({});
    expect(JSON.stringify(raw)).not.toContain('Bonjour"');
    const page = await bob.direct.messages(conv.id, null, null);
    expect(page.messages.map((m) => m.text)).toEqual(["Bonjour"]);
    expect(page.messages[0]?.mine).toBe(false);
    await expect(
      ada.direct.send({ conversationId: conv.id, body: "   " }),
    ).rejects.toMatchObject(refused("social.errors.empty-message"));
  });

  test("a stranger cannot read the thread", async () => {
    const { conv } = await friends();
    const eve = await personOf(kit, { name: "Eve", handle: uniqueHandle() });
    await expect(
      eve.direct.messages(conv.id, null, null),
    ).rejects.toBeDefined();
  });

  test("events tell the other member of a new message, a read and typing", async () => {
    const { ada, bob, conv, events } = await friends();
    const bobHears = listen(events, bob.id);
    const adaHears = listen(events, ada.id);
    await ada.direct.typing(conv.id, true);
    const sent = await ada.direct.send({ conversationId: conv.id, body: "hi" });
    await bob.direct.markRead(conv.id);
    const heardByBob = await bobHears.stop();
    const heardByAda = await adaHears.stop();
    expect(heardByBob.map((e) => e.type)).toEqual(["typing", "message"]);
    expect(heardByBob[1]).toMatchObject({ change: "new", messageId: sent.id });
    expect(JSON.stringify(heardByBob)).not.toContain('hi"');
    expect(heardByAda.some((e) => e.type === "read")).toBe(true);
  });

  test("reciprocal opt-out: hiding typing and receipts hides the other's", async () => {
    const { ada, bob, conv, events } = await friends();
    await bob.presence.update({ showTyping: false, showReceipts: false });
    const bobHears = listen(events, bob.id);
    const adaHears = listen(events, ada.id);
    await ada.direct.typing(conv.id, true);
    await bob.direct.markRead(conv.id);
    expect(await bobHears.stop()).toEqual([]);
    expect((await adaHears.stop()).filter((e) => e.type === "read")).toEqual(
      [],
    );
    const seen = await ada.direct.messages(conv.id, null, null);
    expect(seen.messages.every((m) => !m.readByOther)).toBe(true);
  });

  test("the sender edits and deletes their own message only", async () => {
    const { ada, bob, conv } = await friends();
    const sent = await ada.direct.send({ conversationId: conv.id, body: "v1" });
    await expect(bob.direct.edit(sent.id, "x")).rejects.toMatchObject(
      refused("social.errors.not-editable"),
    );
    const edited = await ada.direct.edit(sent.id, "v2");
    expect(edited.text).toBe("v2");
    expect(edited.editedAt).not.toBeNull();
    const removed = await ada.direct.remove(sent.id);
    expect(removed.deleted).toBe(true);
    expect(removed.text).toBe("");
    const page = await bob.direct.messages(conv.id, null, null);
    expect(page.messages[0]?.deleted).toBe(true);
  });

  test("replies quote the message; a foreign target is refused", async () => {
    const { ada, bob, conv } = await friends();
    const first = await ada.direct.send({
      conversationId: conv.id,
      body: "question",
    });
    const answer = await bob.direct.send({
      conversationId: conv.id,
      body: "réponse",
      replyToId: first.id,
    });
    expect(answer.replyTo?.text).toBe("question");
    await expect(
      bob.direct.send({
        conversationId: conv.id,
        body: "x",
        replyToId: "507f1f77bcf86cd799439011",
      }),
    ).rejects.toMatchObject(refused("social.errors.message-not-found"));
  });

  test("reactions: one per member, from the set, null removes", async () => {
    const { ada, bob, conv } = await friends();
    const sent = await ada.direct.send({ conversationId: conv.id, body: "ok" });
    await bob.direct.react(sent.id, "👍");
    const both = await ada.direct.react(sent.id, "👍");
    expect(both.reactions).toEqual([{ emoji: "👍", count: 2, mine: true }]);
    const switched = await ada.direct.react(sent.id, "❤️");
    expect(switched.reactions.map((r) => r.emoji).sort()).toEqual(
      ["❤️", "👍"].sort(),
    );
    await expect(ada.direct.react(sent.id, "💩")).rejects.toMatchObject(
      refused("social.errors.invalid-emoji"),
    );
    const cleared = await ada.direct.react(sent.id, null);
    expect(cleared.reactions).toEqual([{ emoji: "👍", count: 1, mine: false }]);
  });

  test("pins are per conversation and capped", async () => {
    const { ada, conv } = await friends();
    const sent = await ada.direct.send({
      conversationId: conv.id,
      body: "épinglé",
    });
    await ada.direct.pin(sent.id, true);
    expect((await ada.direct.pinned(conv.id)).map((m) => m.id)).toEqual([
      sent.id,
    ]);
    await ada.direct.pin(sent.id, false);
    expect(await ada.direct.pinned(conv.id)).toEqual([]);
  });

  test("unread counts reset when read; the list shows the last message", async () => {
    const { ada, bob, conv } = await friends();
    await ada.direct.send({ conversationId: conv.id, body: "un" });
    await ada.direct.send({ conversationId: conv.id, body: "deux" });
    const [before] = await bob.direct.list();
    expect(before?.unreadCount).toBe(2);
    expect(before?.lastMessage?.text).toBe("deux");
    const after = await bob.direct.markRead(conv.id);
    expect(after.unreadCount).toBe(0);
  });

  test("messages page backwards with `before`", async () => {
    const { ada, conv } = await friends();
    for (const n of [1, 2, 3]) {
      await ada.direct.send({ conversationId: conv.id, body: `m${n}` });
    }
    const first = await ada.direct.messages(conv.id, 2, null);
    expect(first.hasMore).toBe(true);
    const older = await ada.direct.messages(conv.id, 2, first.messages[0]?.id);
    expect(older.messages).toHaveLength(1);
    expect(older.hasMore).toBe(false);
  });

  test("a voice message adopts the clip and carries its transcript", async () => {
    const adopted: string[] = [];
    const events = localDirectEvents();
    const ada = await personOf(kit, {
      name: "Ada",
      handle: uniqueHandle(),
      events,
      now,
      voice: { adopt: async (_o, key) => void adopted.push(key) },
    });
    const bobHandle = uniqueHandle();
    const bob = await personOf(kit, {
      name: "Bob",
      handle: bobHandle,
      events,
      now,
    });
    await ada.friends.request(bobHandle);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    const conv = await ada.direct.open(bob.id);
    const voice = await ada.direct.sendVoice({
      conversationId: conv.id,
      clipKey: crypto.randomUUID(),
      seconds: 4,
    });
    expect(voice.kind).toBe("VOICE");
    expect(voice.transcript).toBe("bonjour");
    expect(voice.voiceSeconds).toBe(4);
    expect(adopted).toHaveLength(1);
  });

  test("a voice clip that cannot be read is refused", async () => {
    const events = localDirectEvents();
    const ada = await personOf(kit, {
      name: "Ada",
      handle: uniqueHandle(),
      events,
      now,
      voice: { read: async () => undefined },
    });
    const bobHandle = uniqueHandle();
    const bob = await personOf(kit, {
      name: "Bob",
      handle: bobHandle,
      events,
      now,
    });
    await ada.friends.request(bobHandle);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    const conv = await ada.direct.open(bob.id);
    await expect(
      ada.direct.sendVoice({
        conversationId: conv.id,
        clipKey: crypto.randomUUID(),
        seconds: 3,
      }),
    ).rejects.toMatchObject(refused("social.errors.voice-unavailable"));
  });
});
