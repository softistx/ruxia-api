import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { noWebhookEvents } from "~/webhooks";
import { appMongo } from "../../config/db";
import { participantKey } from "./integration.calls.rules";
import { IntegrationMessagesService } from "./integration.messages.service";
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
  scopes: ["messages"],
});
const appA = viewer(`test-a-${crypto.randomUUID()}`);
const appB = viewer(`test-b-${crypto.randomUUID()}`);

const ISS = "https://id.example";
const person = (sub: string, role = "staff") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const ref = (sub: string) => ({ iss: ISS, sub });
const input = (reference = "appointment-1", namespace = "clinic") => ({
  namespace,
  ref: reference,
  participants: [person("doc"), person("pat", "patient"), person("nurse")],
});
const service = new IntegrationMessagesService({
  mongo: appMongo,
  events: noWebhookEvents,
  now,
});

const clean = async () => {
  const filter = { appId: { $in: [appA.appId, appB.appId] } };
  await appMongo.db.integrationConversations.raw.deleteMany(filter);
  await appMongo.db.integrationMessages.raw.deleteMany(filter);
};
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

const say = (
  viewerOf: IntegrationViewer,
  conversationId: string,
  sub: string,
  text: string,
  clientId: string = crypto.randomUUID(),
) =>
  service.post(viewerOf, {
    conversationId,
    sender: ref(sub),
    text,
    clientId,
  });

describe("creating a conversation", () => {
  test("it keeps the participants with derived keys", async () => {
    const made = await service.create(appA, input());
    expect(made).toMatchObject({
      appId: appA.appId,
      namespace: "clinic",
      ref: "appointment-1",
      state: "OPEN",
      lastSeq: 0,
      lastMessageAt: null,
      deletedAt: null,
    });
    expect(made.participants.map((p) => p.key)).toEqual(
      ["doc", "pat", "nurse"].map((sub) => participantKey(ISS, sub)),
    );
  });

  test("the same ref answers the same conversation; another namespace or app does not", async () => {
    const first = await service.create(appA, input());
    expect(String((await service.create(appA, input()))._id)).toBe(
      String(first._id),
    );
    expect(
      String((await service.create(appA, input("appointment-1", "other")))._id),
    ).not.toBe(String(first._id));
    expect(String((await service.create(appB, input()))._id)).not.toBe(
      String(first._id),
    );
  });

  test("a bad namespace or participant list is refused", async () => {
    expect(await codeOf(service.create(appA, input("r", "a b")))).toBe(
      "integration.errors.invalid-namespace",
    );
    expect(
      await codeOf(
        service.create(appA, { ...input(), participants: [person("only")] }),
      ),
    ).toBe("integration.errors.invalid-conversation-participants");
  });
});

describe("reading", () => {
  test("an app reads only its own conversations", async () => {
    const made = await service.create(appA, input());
    const id = String(made._id);
    expect(String((await service.find(appA, id))._id)).toBe(id);
    expect(await codeOf(service.find(appB, id))).toBe(
      "integration.errors.conversation-not-found",
    );
    expect(await codeOf(service.find(appA, "junk"))).toBe(
      "integration.errors.conversation-not-found",
    );
  });

  test("the list is scoped to the namespace, filtered by ref and participant, paged", async () => {
    await service.create(appA, input("r1"));
    await service.create(appA, {
      ...input("r2"),
      participants: [person("x"), person("y")],
    });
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
      (
        await service.list(appA, {
          namespace: "clinic",
          participant: ref("pat"),
        })
      ).totalCount,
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

describe("participants", () => {
  test("adding is idempotent and capped; removing keeps the messages and the last person", async () => {
    const id = String((await service.create(appA, input()))._id);
    await say(appA, id, "nurse", "hi");
    const added = await service.addParticipants(appA, id, [
      person("nurse", "changed"),
      person("new", "guest"),
    ]);
    expect(added.participants.map((p) => p.sub)).toEqual([
      "doc",
      "pat",
      "nurse",
      "new",
    ]);
    expect(added.participants.find((p) => p.sub === "nurse")?.role).toBe(
      "staff",
    );
    const left = await service.removeParticipant(appA, id, ref("nurse"));
    expect(left.participants.map((p) => p.sub)).toEqual(["doc", "pat", "new"]);
    const thread = await service.thread(appA, id, {});
    expect(thread.edges[0]?.node.sender.sub).toBe("nurse");
    expect(
      await codeOf(service.removeParticipant(appA, id, ref("nurse"))),
    ).toBe("integration.errors.participant-not-found");
    await service.removeParticipant(appA, id, ref("doc"));
    await service.removeParticipant(appA, id, ref("pat"));
    expect(await codeOf(service.removeParticipant(appA, id, ref("new")))).toBe(
      "integration.errors.invalid-conversation-participants",
    );
    expect(
      await codeOf(
        service.addParticipants(
          appA,
          id,
          Array.from({ length: 50 }, (_, i) => person(`bulk${i}`)),
        ),
      ),
    ).toBe("integration.errors.invalid-conversation-participants");
    expect(await codeOf(service.addParticipants(appB, id, [person("z")]))).toBe(
      "integration.errors.conversation-not-found",
    );
  });
});

describe("posting", () => {
  test("messages take the next seq and read in time order", async () => {
    const id = String((await service.create(appA, input()))._id);
    at(1000);
    const first = await say(appA, id, "pat", "  hello  ");
    at(2000);
    const second = await say(appA, id, "doc", "hi");
    expect([first.seq, second.seq]).toEqual([1, 2]);
    expect(first).toMatchObject({
      text: "hello",
      sender: { sub: "pat", displayName: "Person pat" },
    });
    const read = await service.find(appA, id);
    expect(read.lastMessageAt?.getTime()).toBe(t0.getTime() + 2000);
    const page = await service.thread(appA, id, { first: 1 });
    expect(page.edges.map((e) => e.node.text)).toEqual(["hello"]);
    const next = await service.thread(appA, id, {
      first: 1,
      after: page.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => e.node.text)).toEqual(["hi"]);
    expect(next.totalCount).toBe(2);
  });

  test("a retry with the same clientId is the same message; another sender's is not", async () => {
    const id = String((await service.create(appA, input()))._id);
    const once = await say(appA, id, "pat", "hello", "c-1");
    const twice = await say(appA, id, "pat", "hello again", "c-1");
    expect(String(twice._id)).toBe(String(once._id));
    expect(twice.text).toBe("hello");
    const other = await say(appA, id, "doc", "hello", "c-1");
    expect(String(other._id)).not.toBe(String(once._id));
    expect((await service.thread(appA, id, {})).totalCount).toBe(2);
    const raced = await Promise.all([
      say(appA, id, "doc", "x", "c-2"),
      say(appA, id, "doc", "x", "c-2"),
    ]);
    expect(String(raced[0]._id)).toBe(String(raced[1]._id));
  });

  test("only a participant writes, text is not blank, a closed or foreign conversation refuses", async () => {
    const id = String((await service.create(appA, input()))._id);
    expect(await codeOf(say(appA, id, "stranger", "hi"))).toBe(
      "integration.errors.not-conversation-participant",
    );
    expect(await codeOf(say(appA, id, "pat", "   "))).toBe(
      "integration.errors.invalid-message",
    );
    expect(await codeOf(say(appB, id, "pat", "hi"))).toBe(
      "integration.errors.conversation-not-found",
    );
    await service.close(appA, id);
    expect(await codeOf(say(appA, id, "pat", "late"))).toBe(
      "integration.errors.conversation-closed",
    );
  });
});

describe("read state", () => {
  test("the unread count is the others' messages after the last one read", async () => {
    const id = String((await service.create(appA, input()))._id);
    const m1 = await say(appA, id, "doc", "one");
    await say(appA, id, "doc", "two");
    const m3 = await say(appA, id, "pat", "three");
    const unread = async (sub: string) =>
      (await service.participantsOf(await service.find(appA, id))).find(
        (p) => p.sub === sub,
      );
    expect((await unread("pat"))?.unreadCount).toBe(2);
    expect((await unread("doc"))?.unreadCount).toBe(1);
    expect((await unread("nurse"))?.unreadCount).toBe(3);
    at(5000);
    await service.markRead(appA, id, ref("pat"), String(m1._id));
    expect((await unread("pat"))?.unreadCount).toBe(1);
    expect((await unread("pat"))?.lastReadAt?.getTime()).toBe(
      t0.getTime() + 5000,
    );
    await service.markRead(appA, id, ref("pat"), String(m3._id));
    expect((await unread("pat"))?.unreadCount).toBe(0);
    await service.markRead(appA, id, ref("pat"), String(m1._id));
    expect((await unread("pat"))?.unreadCount).toBe(0);
  });

  test("a stranger cannot read, and the message must be the conversation's", async () => {
    const id = String((await service.create(appA, input()))._id);
    const other = String(
      (await service.create(appA, input("appointment-2")))._id,
    );
    const message = await say(appA, other, "doc", "elsewhere");
    expect(await codeOf(service.markRead(appA, id, ref("stranger"), "x"))).toBe(
      "integration.errors.not-conversation-participant",
    );
    expect(
      await codeOf(service.markRead(appA, id, ref("pat"), String(message._id))),
    ).toBe("integration.errors.message-not-found");
    expect(await codeOf(service.markRead(appA, id, ref("pat"), "junk"))).toBe(
      "integration.errors.message-not-found",
    );
  });
});

describe("closing and deleting", () => {
  test("a closed conversation stays readable; closing again changes nothing", async () => {
    const id = String((await service.create(appA, input()))._id);
    await say(appA, id, "pat", "hello");
    at(1000);
    const closed = await service.close(appA, id);
    expect(closed).toMatchObject({ state: "CLOSED" });
    expect(closed.closedAt?.getTime()).toBe(t0.getTime() + 1000);
    at(2000);
    expect((await service.close(appA, id)).closedAt?.getTime()).toBe(
      t0.getTime() + 1000,
    );
    expect((await service.thread(appA, id, {})).totalCount).toBe(1);
  });

  test("a deleted conversation and its messages vanish, and its ref is free again", async () => {
    const id = String((await service.create(appA, input()))._id);
    await say(appA, id, "pat", "hello");
    expect(await service.delete(appA, id)).toBe(id);
    expect(await codeOf(service.find(appA, id))).toBe(
      "integration.errors.conversation-not-found",
    );
    expect(await codeOf(service.thread(appA, id, {}))).toBe(
      "integration.errors.conversation-not-found",
    );
    expect(await codeOf(service.delete(appA, id))).toBe(
      "integration.errors.conversation-not-found",
    );
    expect((await service.list(appA, { namespace: "clinic" })).totalCount).toBe(
      0,
    );
    const again = await service.create(appA, input());
    expect(String(again._id)).not.toBe(id);
    const kept = await appMongo.db.integrationMessages.raw.countDocuments({
      conversationId: id,
      deletedAt: { $ne: null },
    });
    expect(kept).toBe(1);
    expect(await codeOf(service.delete(appB, String(again._id)))).toBe(
      "integration.errors.conversation-not-found",
    );
  });
});
