import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../config/db";
import { AiSettingsService } from "../social/services/ai-settings.service";
import { CallAssistantChatService } from "./calls.assistant.chat.service";
import { ASSISTANT_TURNS_MAX } from "./calls.assistant.rules";

const kit = authApp();
const now = () => new Date();
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const rooms: string[] = [];
const callers: string[] = [];

afterAll(async () => {
  await clearSocial();
  await appMongo.db.personas.raw.deleteMany({});
  await appMongo.db.callRooms.raw.deleteMany({
    conversationId: { $in: rooms },
  });
  await appMongo.db.calls.raw.deleteMany({ callerId: { $in: callers } });
});

// The service over `person`'s social services, a model that says "Présent."
// and background work awaited by `settled`.
function chatOf(person: Person) {
  const spent: string[] = [];
  const tasks: Promise<unknown>[] = [];
  const chat = new CallAssistantChatService({
    mongo: appMongo,
    answering: {
      ...person.groupPorts,
      models: {
        requireAvailable: async () =>
          ({ _id: "m", provider: "test", providerModel: "m" }) as never,
        firstFiltered: async () => ({ _id: "m" }) as never,
      },
      adapters: {
        adapterFor: () => fakeModel([{ text: "Présent.", usage }]),
      },
      spend: async (ownerId) => {
        spent.push(ownerId);
      },
      withinBudget: async () => true,
      warn: () => {},
    },
    seal: person.groupPorts.seal,
    background: {
      run: (_name, task) => {
        tasks.push(task());
      },
    },
    optedOut: (ids) =>
      new AiSettingsService(appMongo, person.viewer).optedOut(ids),
    groups: person.groups,
    groupMessages: person.groupMessages,
    direct: person.direct,
  });
  return { chat, spent, settled: () => Promise.all(tasks) };
}

const personaFor = (ownerId: string) =>
  appMongo.as(ownerId).db.personas.create({
    name: "Nova",
    ownerId,
    type: "assistant",
    mature: false,
    defaultModelId: "m",
  } as never);

const assistant = (personaId: string, by: string) => ({
  assistantPersonaId: personaId,
  assistantBy: by,
  assistantSince: new Date(),
});

const lastOf = async (conversationId: string) => {
  const [message] = await appMongo.db.directMessages.findMany({
    filter: { conversationId },
    sort: { _id: -1 },
    limit: 1,
  });
  if (!message) throw new Error("no message");
  return message;
};

async function groupWithRoom() {
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle(), now });
  const group = await ada.groups.create({ name: "G", memberIds: [] });
  const persona = await personaFor(ada.id);
  rooms.push(group.id);
  const room = await appMongo.db.callRooms.create({
    conversationId: group.id,
    kind: "AUDIO",
    startedBy: ada.id,
    ...assistant(String(persona._id), ada.id),
  } as never);
  const ask = async (body: string) => {
    await ada.groupMessages.send({ groupId: group.id, body });
    return lastOf(group.id);
  };
  const doc = async () => {
    const found = await ada.groups.load(group.id);
    if (!found) throw new Error("no group");
    return found;
  };
  return { ada, group, persona, room, ask, doc, ...chatOf(ada) };
}

async function friendsInCall() {
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle(), now });
  const handle = uniqueHandle();
  const bob = await personOf(kit, { name: "Bob", handle, now });
  await ada.friends.request(handle);
  const [request] = await bob.friends.requests("INCOMING");
  await bob.friends.respond(request?.id ?? "", true);
  const conv = await ada.direct.open(bob.id);
  const persona = await personaFor(ada.id);
  callers.push(ada.id);
  await appMongo.db.calls.create({
    callerId: ada.id,
    calleeId: bob.id,
    kind: "AUDIO",
    state: "ACTIVE",
    ...assistant(String(persona._id), ada.id),
  } as never);
  const doc = await appMongo.db.directConversations.findById(conv.id);
  if (!doc) throw new Error("no conversation");
  return { ada, bob, conv, doc, persona };
}

describe("CallAssistantChatService", () => {
  test("answers a message naming it, on the inviter's budget", async () => {
    const t = await groupWithRoom();
    const asked = await t.ask("Nova, tu es là ?");
    expect(await t.chat.inGroup(await t.doc(), asked)).toBe(
      String(t.persona._id),
    );
    await t.settled();
    const answer = await lastOf(t.group.id);
    expect(answer).toMatchObject({
      personaId: String(t.persona._id),
      personaName: "Nova",
      senderId: t.ada.id,
    });
    expect(t.spent).toEqual([t.ada.id]);
    const room = await appMongo.db.callRooms.findById(t.room._id);
    expect(room?.assistantTurns).toBe(1);
  });

  test("leaves alone a message that does not call it", async () => {
    const t = await groupWithRoom();
    const asked = await t.ask("Tu viens ?");
    expect(await t.chat.inGroup(await t.doc(), asked)).toBeNull();
  });

  test("says nothing when writing is off or the turns are spent", async () => {
    const t = await groupWithRoom();
    const asked = await t.ask("Nova ?");
    const set = (values: object) =>
      appMongo.db.callRooms.raw.updateOne(
        { _id: t.room._id },
        { $set: values },
      );
    await set({ assistantWrites: false });
    expect(await t.chat.inGroup(await t.doc(), asked)).toBeNull();
    await set({ assistantWrites: true, assistantTurns: ASSISTANT_TURNS_MAX });
    await t.chat.inGroup(await t.doc(), asked);
    await t.settled();
    expect((await lastOf(t.group.id)).personaId).toBeNull();
    expect(t.spent).toEqual([]);
  });

  test("gives no answer to a member who refused AI", async () => {
    const t = await groupWithRoom();
    await new AiSettingsService(appMongo, t.ada.viewer).update({
      allowProcessing: false,
    });
    await t.chat.inGroup(await t.doc(), await t.ask("Nova ?"));
    await t.settled();
    expect((await lastOf(t.group.id)).personaId).toBeNull();
  });

  test("answers in a 1:1 while the two are in a call", async () => {
    const t = await friendsInCall();
    const { chat, spent, settled } = chatOf(t.bob);
    await t.bob.direct.send({ conversationId: t.conv.id, body: "Nova ?" });
    await chat.inDirect(t.doc, await lastOf(t.conv.id));
    await settled();
    const answer = await lastOf(t.conv.id);
    expect(answer).toMatchObject({
      personaName: "Nova",
      senderId: t.ada.id,
    });
    expect(spent).toEqual([t.ada.id]);
    // Its inviter reads it as unread, not as their own words.
    const [mine] = await t.ada.direct.list();
    expect(mine?.unreadCount).toBeGreaterThan(1);
    expect(mine?.lastMessage?.mine).toBe(false);
    await expect(
      t.ada.direct.edit(String(answer._id), "Autre"),
    ).rejects.toMatchObject({
      extensions: { code: expect.stringContaining("not-editable") },
    });
  });
});
