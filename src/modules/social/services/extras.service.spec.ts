import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../../config/db";
import { localDirectEvents } from "../direct.events";
import { MessageIndex } from "../search.index";
import { SocialSweep } from "../social.sweep";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const HOUR = 60 * 60 * 1000;

// A clock the spec moves, shared by the people of one test.
function clock() {
  let at = Date.now();
  return {
    now: () => new Date(at),
    advance: (ms: number) => {
      at += ms;
    },
  };
}

async function pair(now: () => Date) {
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

async function team(now: () => Date) {
  const { ada, bob, conv, events } = await pair(now);
  const cyHandle = uniqueHandle();
  const cy = await personOf(kit, { name: "Cy", handle: cyHandle, events, now });
  await ada.friends.request(cyHandle);
  const [request] = await cy.friends.requests("INCOMING");
  await cy.friends.respond(request?.id ?? "", true);
  const group = await ada.groups.create({
    name: "Equipe",
    memberIds: [bob.id, cy.id],
  });
  return { ada, bob, cy, conv, group };
}

const sweepOf = (now: () => Date, people: Person[], clips = { forgot: 0 }) =>
  new SocialSweep({
    mongo: appMongo,
    clips: {
      forget: async () => {
        clips.forgot += 1;
      },
    },
    search: new MessageIndex(appMongo),
    scheduledFor: async (senderId) => {
      const sender = people.find((p) => p.id === senderId) as Person;
      return sender.scheduled;
    },
    ticker: () => () => {},
    intervalMs: 1000,
    batch: 50,
    now,
    log: () => {},
  });

afterAll(clearSocial);

describe("ephemeral messages", () => {
  test("an expired call summary takes its transcript with it", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    const callId = crypto.randomUUID();
    await appMongo.as(ada.id).db.directMessages.create({
      conversationId: conv.id,
      senderId: ada.id,
      kind: "CALL_SUMMARY",
      body: "",
      expiresAt: new Date(time.now().getTime() + HOUR),
      call: {
        callId,
        callType: "CALL",
        startedAt: time.now(),
        endedAt: time.now(),
      },
    });
    await appMongo.as(bob.id).db.callTranscripts.create({
      callId,
      callType: "CALL",
      conversationId: conv.id,
      speakerId: bob.id,
      seq: 1,
      sessionId: "s",
      segmentId: "1",
      language: "fr",
      text: "sealed",
      startedAt: time.now(),
    });
    time.advance(2 * HOUR);
    await sweepOf(time.now, [ada, bob]).tick();
    expect(await appMongo.db.callTranscripts.count({ callId })).toBe(0);
    expect(
      await appMongo.db.directMessages.count({
        "call.callId": callId,
      } as never),
    ).toBe(0);
  });

  test("a timer expires new messages only, reads filter, the sweep deletes", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    const before = await ada.direct.send({
      conversationId: conv.id,
      body: "avant",
    });
    expect(before.expiresAt).toBeNull();
    const set = await bob.direct.setEphemeral(conv.id, "DAY");
    expect(set.ephemeral).toBe("DAY");
    const timed = await ada.direct.send({
      conversationId: conv.id,
      body: "secret",
    });
    expect(timed.expiresAt?.getTime()).toBe(time.now().getTime() + 24 * HOUR);

    time.advance(25 * HOUR);
    const page = await bob.direct.messages(conv.id, null, null);
    expect(page.messages.map((m) => m.id)).toEqual([before.id]);
    const swept = await sweepOf(time.now, [ada, bob]).tick();
    expect(swept.expired).toBe(1);
    expect(
      await appMongo.db.directMessages.raw.countDocuments({
        conversationId: conv.id,
        body: { $ne: "" },
      }),
    ).toBe(1);
  });

  test("view once: one open per recipient, then gone for them", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    const sent = await ada.direct.send({
      conversationId: conv.id,
      body: "regarde",
      viewOnce: true,
    });
    expect(sent.viewOnce).toBe(true);
    expect(sent.text).toBe("regarde");
    const hidden = (await bob.direct.messages(conv.id, null, null)).messages[0];
    expect(hidden?.text).toBe("");
    const opened = await bob.direct.openViewOnce(sent.id);
    expect(opened.text).toBe("regarde");
    await expect(bob.direct.openViewOnce(sent.id)).rejects.toMatchObject(
      refused("social.errors.view-once-gone"),
    );
    await expect(ada.direct.openViewOnce(sent.id)).rejects.toMatchObject(
      refused("social.errors.view-once-gone"),
    );
    const after = (await bob.direct.messages(conv.id, null, null)).messages[0];
    expect(after?.text).toBe("");
    expect(
      (await ada.direct.messages(conv.id, null, null)).messages[0]?.text,
    ).toBe("regarde");
  });

  test("ephemeral content is never searched", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    await ada.direct.send({ conversationId: conv.id, body: "zorglub durable" });
    await ada.direct.send({
      conversationId: conv.id,
      body: "zorglub cache",
      viewOnce: true,
    });
    const found = await bob.search.search({ query: "zorglub" });
    expect(found.messages.map((m) => m.snippet)).toEqual(["zorglub durable"]);
    await bob.direct.setEphemeral(conv.id, "WEEK");
    await ada.direct.send({
      conversationId: conv.id,
      body: "zorglub minuteur",
    });
    expect(
      (await bob.search.search({ query: "zorglub" })).messages,
    ).toHaveLength(1);
  });
});

describe("polls", () => {
  test("a group poll: vote, change, anonymous, close", async () => {
    const time = clock();
    const { ada, bob, group } = await team(time.now);
    const message = await ada.polls.create({
      target: "GROUP",
      targetId: group.id,
      question: "Où ?",
      options: ["Parc", "Cinéma", "parc"],
      anonymous: true,
    });
    expect(message.kind).toBe("POLL");
    const voted = await bob.polls.vote(message.id, ["o1"]);
    expect(voted.options[0]?.votes).toBe(1);
    const changed = await bob.polls.vote(message.id, ["o2"]);
    expect(changed.options.map((o) => o.votes)).toEqual([0, 1]);
    expect(changed.options[1]?.voterIds).toBeNull();
    await expect(
      bob.polls.vote(message.id, ["o1", "o2"]),
    ).rejects.toMatchObject(refused("social.errors.invalid-poll"));
    await expect(bob.polls.close(message.id)).rejects.toBeDefined();
    await ada.polls.close(message.id);
    await expect(bob.polls.vote(message.id, ["o1"])).rejects.toMatchObject(
      refused("social.errors.poll-closed"),
    );
  });

  test("a poll needs a question and two options", async () => {
    const time = clock();
    const { ada, conv } = await pair(time.now);
    await expect(
      ada.polls.create({
        target: "DIRECT",
        targetId: conv.id,
        question: "Seul ?",
        options: ["un"],
      }),
    ).rejects.toMatchObject(refused("social.errors.invalid-poll"));
  });
});

describe("scheduled messages", () => {
  test("listed, cancellable, sent by the sweep as the sender", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    const when = new Date(time.now().getTime() + 2 * HOUR);
    await expect(
      ada.scheduled.schedule({
        target: "DIRECT",
        targetId: conv.id,
        body: "trop tôt",
        sendAt: new Date(time.now().getTime() + 1000),
      }),
    ).rejects.toMatchObject(refused("social.errors.invalid-schedule"));
    const kept = await ada.scheduled.schedule({
      target: "DIRECT",
      targetId: conv.id,
      body: "plus tard",
      sendAt: when,
    });
    const dropped = await ada.scheduled.schedule({
      target: "DIRECT",
      targetId: conv.id,
      body: "annulé",
      sendAt: when,
    });
    expect((await ada.scheduled.list()).map((s) => s.body)).toEqual([
      "plus tard",
      "annulé",
    ]);
    expect(await bob.scheduled.list()).toEqual([]);
    await ada.scheduled.cancel(dropped.id);
    await expect(bob.scheduled.cancel(kept.id)).rejects.toBeDefined();

    const sweep = sweepOf(time.now, [ada, bob]);
    expect((await sweep.tick()).delivered).toBe(0);
    time.advance(3 * HOUR);
    expect((await sweep.tick()).delivered).toBe(1);
    const texts = (await bob.direct.messages(conv.id, null, null)).messages.map(
      (m) => m.text,
    );
    expect(texts).toEqual(["plus tard"]);
    expect(await ada.scheduled.list()).toEqual([]);
  });
});

describe("global search", () => {
  test("people, spaces and messages; blocked pairs and strangers stay out", async () => {
    const time = clock();
    const { ada, bob, cy, group } = await team(time.now);
    await ada.groupMessages.send({ groupId: group.id, body: "quasar orbite" });
    const found = await bob.search.search({ query: "quasar orbite" });
    expect(found.messages).toHaveLength(1);
    expect(found.messages[0]?.spaceName).toBe("Equipe");
    expect(
      (await bob.search.search({ query: "quasar absent" })).messages,
    ).toEqual([]);
    expect((await bob.search.search({ query: "equi" })).spaces).toHaveLength(1);
    expect((await bob.search.search({ query: "x" })).messages).toEqual([]);

    const stranger = await personOf(kit, {
      name: "Eve",
      handle: uniqueHandle(),
      now: time.now,
    });
    expect(
      (await stranger.search.search({ query: "quasar" })).messages,
    ).toEqual([]);
    expect((await cy.search.search({ query: "quasar" })).messages).toHaveLength(
      1,
    );
  });

  test("a deleted message leaves the index", async () => {
    const time = clock();
    const { ada, bob, conv } = await pair(time.now);
    const sent = await ada.direct.send({
      conversationId: conv.id,
      body: "pulsar fugace",
    });
    expect(
      (await bob.search.search({ query: "pulsar" })).messages,
    ).toHaveLength(1);
    await ada.direct.remove(sent.id);
    expect((await bob.search.search({ query: "pulsar" })).messages).toEqual([]);
  });
});
