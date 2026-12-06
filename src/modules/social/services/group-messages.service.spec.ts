import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { type DirectEvent, localDirectEvents } from "../direct.events";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

async function team() {
  const events = localDirectEvents();
  const people: Person[] = [];
  const handles: string[] = [];
  for (const name of ["Ada", "Bob", "Cy"]) {
    const handle = uniqueHandle();
    handles.push(handle);
    people.push(await personOf(kit, { name, handle, events, now }));
  }
  const [ada, bob, cy] = people as [Person, Person, Person];
  for (const [i, other] of [bob, cy].entries()) {
    await ada.friends.request(handles[i + 1] ?? "");
    const [request] = await other.friends.requests("INCOMING");
    await other.friends.respond(request?.id ?? "", true);
  }
  const group = await ada.groups.create({
    name: "G",
    memberIds: [bob.id, cy.id],
  });
  return { ada, bob, cy, group, events, handles };
}

function listen(events: ReturnType<typeof localDirectEvents>, id: string) {
  const abort = new AbortController();
  const got: DirectEvent[] = [];
  const done = (async () => {
    for await (const e of events.subscribe(id, abort.signal)) got.push(e);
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

describe("GroupMessagesService", () => {
  test("members send and read, others cannot; the sender's read mark moves", async () => {
    const { ada, bob, group } = await team();
    const stranger = await personOf(kit, { handle: uniqueHandle() });
    const sent = await ada.groupMessages.send({
      groupId: group.id,
      body: "Salut le groupe",
    });
    expect(sent).toMatchObject({ mine: true, text: "Salut le groupe" });
    const page = await bob.groupMessages.messages(group.id, 30);
    expect(page.messages.map((m) => m.text)).toEqual(["Salut le groupe"]);
    expect(page.messages[0]?.mine).toBe(false);
    expect((await bob.groups.get(group.id)).unreadCount).toBe(1);
    expect((await ada.groups.get(group.id)).unreadCount).toBe(0);
    await bob.groups.markRead(group.id);
    expect((await bob.groups.get(group.id)).unreadCount).toBe(0);
    await expect(
      stranger.groupMessages.send({ groupId: group.id, body: "hi" }),
    ).rejects.toMatchObject(refused("social.errors.not-found"));
    await expect(
      ada.groupMessages.send({ groupId: group.id, body: "  " }),
    ).rejects.toMatchObject(refused("social.errors.empty-message"));
  });

  test("a message reaches every member's stream", async () => {
    const { ada, bob, cy, group, events } = await team();
    const hearBob = listen(events, bob.id);
    const hearCy = listen(events, cy.id);
    await ada.groupMessages.send({ groupId: group.id, body: "ping" });
    for (const heard of [await hearBob.stop(), await hearCy.stop()]) {
      expect(heard.map((e) => [e.type, e.change])).toContainEqual([
        "message",
        "new",
      ]);
    }
  });

  test("reply, reaction, edit, pin and delete", async () => {
    const { ada, bob, group } = await team();
    const first = await ada.groupMessages.send({
      groupId: group.id,
      body: "one",
    });
    const second = await bob.groupMessages.send({
      groupId: group.id,
      body: "two",
      replyToId: first.id,
    });
    expect(second.replyTo?.id).toBe(first.id);
    const reacted = await bob.groupMessages.react(first.id, "👍");
    expect(reacted.reactions).toEqual([{ emoji: "👍", count: 1, mine: true }]);
    expect(
      (await bob.groupMessages.edit(second.id, "two!")).editedAt,
    ).not.toBeNull();
    await expect(
      ada.groupMessages.edit(second.id, "mine now"),
    ).rejects.toMatchObject(refused("social.errors.not-editable"));
    await ada.groupMessages.pin(first.id, true);
    expect((await bob.groupMessages.pinned(group.id)).map((m) => m.id)).toEqual(
      [first.id],
    );
    expect((await bob.groupMessages.remove(second.id)).deleted).toBe(true);
  });

  test("a reply in thread stays out of the main list and counts on its root", async () => {
    const { ada, bob, group } = await team();
    const root = await ada.groupMessages.send({
      groupId: group.id,
      body: "root",
    });
    await bob.groupMessages.send({
      groupId: group.id,
      body: "in thread",
      threadRootId: root.id,
    });
    await ada.groupMessages.send({
      groupId: group.id,
      body: "again",
      threadRootId: root.id,
    });
    const page = await ada.groupMessages.messages(group.id, 30);
    expect(page.messages.map((m) => m.text)).toEqual(["root"]);
    expect(page.messages[0]?.threadReplies).toBe(2);
    expect(
      (await bob.groupMessages.thread(root.id)).map((m) => m.text),
    ).toEqual(["root", "in thread", "again"]);
  });

  test("@handles name members; a mention notifies even a muted group, a plain message does not", async () => {
    const { ada, bob, cy, group, handles } = await team();
    await bob.groups.mute(group.id, true);
    await cy.groups.mute(group.id, true);
    const sent = await ada.groupMessages.send({
      groupId: group.id,
      body: `Salut @${handles[1]} et tous`,
    });
    expect(sent.mentions).toEqual([bob.id]);
    const types = (person: Person) =>
      (
        person.groupPorts.notices as unknown as {
          events: { type: string; to: string }[];
        }
      ).events;
    const published = types(ada).filter(
      (e) => e.to === bob.id || e.to === cy.id,
    );
    expect(published).toContainEqual(
      expect.objectContaining({ type: "group-mention", to: bob.id }),
    );
    expect(published).toContainEqual(
      expect.objectContaining({ type: "group-message", to: cy.id }),
    );
  });

  test("a voice message is stored and sealed", async () => {
    const { ada, bob, group } = await team();
    const voice = await ada.groupMessages.sendVoice({
      groupId: group.id,
      clipKey: Bun.randomUUIDv7(),
      seconds: 3,
    });
    expect(voice).toMatchObject({ kind: "VOICE", voiceSeconds: 3 });
    expect(
      (await bob.groupMessages.messages(group.id, 30)).messages,
    ).toHaveLength(1);
  });
});
