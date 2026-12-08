import { beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { makePersona } from "~/personas";
import { appMongo } from "../../../config/db";
import { ConversationsService } from "./conversations.service";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const offline = "spec-conv:offline";
const disabled = "spec-conv:disabled";

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
  await appMongo.db.models.createMany(
    [offline, disabled].map((_id) => ({
      _id,
      provider: "ollama" as const,
      providerModel: `${_id.slice(10)}:1`,
      label: _id,
      capabilities: [],
      contextWindow: 32_768,
      enabled: _id === offline,
    })),
  );
});

type Member = Awaited<ReturnType<typeof memberOf>>;

const persona = (ada: Member, extra = {}) =>
  makePersona(ada.personas, { name: "Sage", defaultModelId: sonnet, ...extra });

// Gives a conversation a first exchange, so it is listed.
async function said(ada: Member, id: string, at: Date) {
  const conversation = await ada.conversations.find(id);
  await appMongo.db.conversations.raw.updateOne(
    { _id: conversation._id },
    { $set: { activeLeafId: conversation._id, lastMessageAt: at } },
  );
}

describe("ConversationsService: starting", () => {
  test("starts on the persona's model with its name and avatar kept", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const started = await ada.conversations.start({
      personaId: String(sage._id),
    });
    expect(started).toMatchObject({
      ownerId: ada.id,
      modelId: sonnet,
      title: null,
      activeLeafId: null,
      activeRunId: null,
      personaSnapshot: { name: "Sage", avatarKey: null },
    });
  });

  test("starts from a TEAM persona; another member's PRIVATE one is not found", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const team = await persona(ada, { visibility: "TEAM" });
    const secret = await persona(ada, { name: "Secret" });
    const started = await bea.conversations.start({
      personaId: String(team._id),
    });
    expect(started.ownerId).toBe(bea.id);
    await expect(
      bea.conversations.start({ personaId: String(secret._id) }),
    ).rejects.toMatchObject(refused("personas.errors.not-found"));
  });

  test("a model that is unknown or disabled is refused, an offline one accepted", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const personaId = String(sage._id);
    for (const modelId of [disabled, "nope"]) {
      await expect(
        ada.conversations.start({ personaId, modelId }),
      ).rejects.toMatchObject({
        extensions: {
          code: "conversations.errors.model-unavailable",
          field: "modelId",
        },
      });
    }
    const started = await ada.conversations.start({
      personaId,
      modelId: offline,
    });
    expect(started.modelId).toBe(offline);
  });

  test("deleting the persona deletes its conversation, snapshot kept", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const started = await ada.conversations.start({
      personaId: String(sage._id),
    });
    await ada.personas.remove(String(sage._id));
    const stored = await appMongo.db.conversations.raw.findOne({
      _id: started._id,
    });
    expect(stored?.deletedAt).not.toBeNull();
    expect(stored?.personaSnapshot.name).toBe("Sage");
  });

  test("the persona is null once someone else made it PRIVATE", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const team = await persona(ada, { visibility: "TEAM" });
    const started = await bea.conversations.start({
      personaId: String(team._id),
    });
    await ada.personas.update(String(team._id), { visibility: "PRIVATE" });
    expect(await bea.conversations.personaOf(started)).toBeNull();
  });
});

describe("ConversationsService: reading", () => {
  test("another member gets not-found on a conversation and on setModel", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const sage = await persona(ada);
    const mine = await ada.conversations.start({ personaId: String(sage._id) });
    const id = String(mine._id);
    await expect(bea.conversations.find(id)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
    await expect(bea.conversations.setModel(id, sonnet)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
    await expect(bea.conversations.find("nope")).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
  });

  test("setModel changes the model and refuses a disabled one", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const mine = await ada.conversations.start({ personaId: String(sage._id) });
    const id = String(mine._id);
    const changed = await ada.conversations.setModel(id, offline);
    expect(changed.modelId).toBe(offline);
    await expect(
      ada.conversations.setModel(id, disabled),
    ).rejects.toMatchObject(refused("conversations.errors.model-unavailable"));
  });

  test("the list is ordered, paged, narrowed by persona, and leaves out the empty", async () => {
    const ada = await memberOf(kit);
    const one = await persona(ada, { name: "One" });
    const two = await persona(ada, { name: "Two" });
    const make = async (p: typeof one, at: number) => {
      const c = await ada.conversations.start({ personaId: String(p._id) });
      await said(ada, String(c._id), new Date(at));
      return String(c._id);
    };
    const old = await make(one, 1_000);
    const mid = await make(two, 2_000);
    const recent = await make(one, 3_000);
    await ada.conversations.start({ personaId: String(one._id) });
    const all = await ada.conversations.list({ first: 2 });
    expect(all.totalCount).toBe(3);
    expect(all.edges.map((e) => String(e.node._id))).toEqual([recent, mid]);
    const next = await ada.conversations.list({
      first: 2,
      after: all.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => String(e.node._id))).toEqual([old]);
    const filtered = await ada.conversations.list({
      filter: { personaId: String(one._id) },
    });
    expect(filtered.edges.map((e) => String(e.node._id))).toEqual([
      recent,
      old,
    ]);
    expect(filtered.totalCount).toBe(2);
  });

  test("the list narrows to a persona type, and is unchanged without it", async () => {
    const ada = await memberOf(kit);
    const helper = await persona(ada, { name: "Helper" });
    const friend = await persona(ada, { name: "Friend", type: "COMPANION" });
    const make = async (p: typeof helper, at: number) => {
      const c = await ada.conversations.start({ personaId: String(p._id) });
      await said(ada, String(c._id), new Date(at));
      return String(c._id);
    };
    const withHelper = await make(helper, 1_000);
    const withFriend = await make(friend, 2_000);
    const ids = async (personaType?: "ASSISTANT" | "COMPANION") =>
      (
        await ada.conversations.list(
          personaType === undefined ? {} : { filter: { personaType } },
        )
      ).edges.map((e) => String(e.node._id));
    expect(await ids()).toEqual([withFriend, withHelper]);
    expect(await ids("ASSISTANT")).toEqual([withHelper]);
    expect(await ids("COMPANION")).toEqual([withFriend]);
  });

  test("a malformed persona filter gives an empty page", async () => {
    const ada = await memberOf(kit);
    const page = await ada.conversations.list({
      filter: { personaId: "nope" },
    });
    expect(page).toMatchObject({ totalCount: 0, edges: [] });
  });

  test("a cursor of another list or another member is invalid", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const sage = await persona(ada);
    for (const at of [1_000, 2_000]) {
      const c = await ada.conversations.start({ personaId: String(sage._id) });
      await said(ada, String(c._id), new Date(at));
    }
    const page = await ada.conversations.list({ first: 1 });
    const cursor = page.pageInfo.endCursor;
    await expect(
      bea.conversations.list({ first: 1, after: cursor }),
    ).rejects.toMatchObject(refused("conversations.errors.invalid-cursor"));
    await expect(
      ada.conversations.list({
        first: 1,
        after: cursor,
        filter: { personaId: String(sage._id) },
      }),
    ).rejects.toMatchObject(refused("conversations.errors.invalid-cursor"));
  });
});

describe("delete, restore and the trash", () => {
  test("a deleted conversation is gone from the list and the reads, and restored within 30 days", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const c = await ada.conversations.start({ personaId: String(sage._id) });
    const id = String(c._id);
    await said(ada, id, new Date());
    const deleted = await ada.conversations.delete(id);
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    await expect(ada.conversations.find(id)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
    expect((await ada.conversations.list({})).totalCount).toBe(0);
    const restored = await ada.conversations.restore(id);
    expect(restored.deletedAt).toBeNull();
    expect((await ada.conversations.list({})).totalCount).toBe(1);
    // A live one is returned as it is.
    expect((await ada.conversations.restore(id)).deletedAt).toBeNull();
  });

  test("restore after 30 days is restore-expired, and a purged or foreign one is not-found", async () => {
    let now = new Date();
    const ada = await memberOf(kit, { now: () => now });
    const bea = await memberOf(kit);
    const sage = await persona(ada);
    const c = await ada.conversations.start({ personaId: String(sage._id) });
    const id = String(c._id);
    await said(ada, id, new Date());
    await ada.conversations.delete(id);
    await expect(bea.conversations.restore(id)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
    now = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
    await expect(ada.conversations.restore(id)).rejects.toMatchObject(
      refused("conversations.errors.restore-expired"),
    );
    await appMongo.db.conversations.raw.deleteOne({ _id: c._id });
    await expect(ada.conversations.restore(id)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
    await expect(ada.conversations.restore("nope")).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
  });

  test("the trash lists the viewer's restorable ones, the latest deletion first", async () => {
    let now = new Date();
    const ada = await memberOf(kit, { now: () => now });
    const sage = await persona(ada);
    const made = [];
    for (let i = 0; i < 3; i += 1) {
      const c = await ada.conversations.start({ personaId: String(sage._id) });
      await said(ada, String(c._id), new Date(i * 1000));
      made.push(c);
    }
    for (const c of made) {
      now = new Date(now.getTime() + 1000);
      await ada.conversations.delete(String(c._id));
    }
    // The oldest was deleted long ago: past the window, no longer in the trash.
    await appMongo.db.conversations.raw.updateOne(
      { _id: new ObjectId(String(made[0]?._id)) },
      { $set: { deletedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) } },
    );
    now = new Date();
    const trash = await ada.conversations.list({ filter: { deleted: true } });
    expect(trash.edges.map((edge) => String(edge.node._id))).toEqual([
      String(made[2]?._id),
      String(made[1]?._id),
    ]);
    expect(trash.totalCount).toBe(2);
    expect((await ada.conversations.list({})).totalCount).toBe(0);
  });

  test("a conversation being written is not deleted (stop it first), unlike a stale hold", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const c = await ada.conversations.start({ personaId: String(sage._id) });
    const id = String(c._id);
    await said(ada, id, new Date());
    const held = String(new ObjectId());
    await appMongo.db.conversations.raw.updateOne(
      { _id: c._id },
      { $set: { activeRunId: held } },
    );
    ada.runtime.claim(held);
    await expect(ada.conversations.delete(id)).rejects.toMatchObject(
      refused("conversations.errors.run-in-progress"),
    );
    ada.runtime.unclaim(held);
    expect((await ada.conversations.delete(id)).deletedAt).toBeInstanceOf(Date);
  });
});

describe("ConversationsService: projects", () => {
  test("joins one of the member's live projects, leaves it, and lists by it", async () => {
    const ada = await memberOf(kit);
    const sage = await ada.personas.create({
      name: "Sage",
      defaultModelId: sonnet,
    });
    const conversation = await ada.conversations.start({
      personaId: String(sage._id),
    });
    const id = String(conversation._id);
    const project = String((await ada.projects.create({ name: "P" }))._id);
    expect((await ada.conversations.setProject(id, project)).projectId).toBe(
      project,
    );
    expect((await ada.conversations.find(id)).projectId).toBe(project);
    expect((await ada.conversations.setProject(id, null)).projectId).toBeNull();
    await ada.conversations.setProject(id, project);
    await ada.runMessages.insertExchange({
      assistantId: new ObjectId(),
      conversation,
      parentId: null,
      text: "hi",
      modelId: sonnet,
    });
    const listed = await ada.conversations.list({
      filter: { projectId: project },
    });
    expect(listed.edges.map((edge) => String(edge.node._id))).toEqual([id]);
    expect(
      (await ada.conversations.list({ filter: { projectId: "junk" } }))
        .totalCount,
    ).toBe(0);
  });

  test("refuses a project that is deleted, another member's or unknown, and another member's conversation", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const sage = await ada.personas.create({
      name: "Sage",
      defaultModelId: sonnet,
    });
    const id = String(
      (await ada.conversations.start({ personaId: String(sage._id) }))._id,
    );
    const hers = String((await bea.projects.create({ name: "Hers" }))._id);
    const gone = String((await ada.projects.create({ name: "Gone" }))._id);
    await ada.projects.delete(gone);
    for (const projectId of [hers, gone, "junk"]) {
      await expect(
        ada.conversations.setProject(id, projectId),
      ).rejects.toMatchObject(refused("projects.errors.not-found"));
    }
    await expect(bea.conversations.setProject(id, hers)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
  });
});

describe("ConversationsService: snapshotShown", () => {
  const conversation = (avatarKey: string | null) =>
    ({
      personaId: new ObjectId(),
      personaSnapshot: { name: "Sage", avatarKey },
    }) as never;
  const serviceOver = (sealed: boolean, found: boolean) =>
    new ConversationsService(
      {} as never,
      {} as never,
      {
        findIncludingDeleted: async () => {
          if (!found) throw refusedNotFound();
          return { mature: true };
        },
        sealed: async () => sealed,
      } as never,
      {} as never,
      null,
      () => new Date(),
      {} as never,
      (async () => 0) as never,
    );
  const refusedNotFound = () =>
    Object.assign(new Error("not found"), {
      extensions: { code: "personas.errors.not-found" },
    });

  test("keeps the avatar when the persona is open to the viewer", async () => {
    expect(
      await serviceOver(false, true).snapshotShown(conversation("k")),
    ).toEqual({
      name: "Sage",
      avatarKey: "k",
    });
  });

  test("closes the avatar, keeping the name, when the persona is sealed", async () => {
    expect(
      await serviceOver(true, true).snapshotShown(conversation("k")),
    ).toEqual({
      name: "Sage",
      avatarKey: null,
    });
  });

  test("closes the avatar when the persona is no longer readable", async () => {
    expect(
      await serviceOver(false, false).snapshotShown(conversation("k")),
    ).toEqual({ name: "Sage", avatarKey: null });
  });
});

describe("ConversationsService: a companion's single thread", () => {
  const lia = (ada: Member) => persona(ada, { name: "Lia", type: "COMPANION" });

  test("start and open return the same thread, even in a race", async () => {
    const ada = await memberOf(kit);
    const personaId = String((await lia(ada))._id);
    const threads = await Promise.all([
      ada.conversations.open(personaId),
      ada.conversations.start({ personaId }),
      ada.conversations.open(personaId),
      ada.conversations.start({ personaId }),
    ]);
    expect(new Set(threads.map((t) => String(t._id))).size).toBe(1);
    expect(
      await appMongo.db.conversations.raw.countDocuments({
        ownerId: ada.id,
        personaId: threads[0]?.personaId,
      }),
    ).toBe(1);
  });

  test("each member has a thread of their own with a shared companion", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const personaId = String((await lia(ada))._id);
    await ada.personas.update(personaId, { visibility: "TEAM" });
    const mine = await ada.conversations.open(personaId);
    const theirs = await bea.conversations.open(personaId);
    expect(String(mine._id)).not.toBe(String(theirs._id));
  });

  test("an assistant keeps several conversations, and open refuses it", async () => {
    const ada = await memberOf(kit);
    const sage = await persona(ada);
    const personaId = String(sage._id);
    const first = await ada.conversations.start({ personaId });
    const second = await ada.conversations.start({ personaId });
    expect(String(first._id)).not.toBe(String(second._id));
    await expect(ada.conversations.open(personaId)).rejects.toMatchObject(
      refused("conversations.errors.not-a-companion"),
    );
  });

  test("the companion's thread cannot be deleted", async () => {
    const ada = await memberOf(kit);
    const thread = await ada.conversations.open(String((await lia(ada))._id));
    await expect(
      ada.conversations.delete(String(thread._id)),
    ).rejects.toMatchObject(refused("conversations.errors.companion-thread"));
  });

  test("the thread of a deleted companion is deleted with it", async () => {
    const ada = await memberOf(kit);
    const personaId = String((await lia(ada))._id);
    const thread = await ada.conversations.open(personaId);
    await ada.personas.remove(personaId);
    const stored = await appMongo.db.conversations.raw.findOne({
      _id: thread._id,
    });
    expect(stored?.deletedAt).not.toBeNull();
  });

  test("the active thread of a persona that is no longer a companion can be deleted", async () => {
    const ada = await memberOf(kit);
    const liaPersona = await lia(ada);
    const thread = await ada.conversations.open(String(liaPersona._id));
    await appMongo.db.personas.raw.updateOne(
      { _id: liaPersona._id },
      { $set: { type: "assistant" } },
    );
    const gone = await ada.conversations.delete(String(thread._id));
    expect(gone.deletedAt).not.toBeNull();
  });

  test("a retired thread stays stored but is unlisted, and a new one opens", async () => {
    const ada = await memberOf(kit);
    const personaId = String((await lia(ada))._id);
    const old = await ada.conversations.open(personaId);
    await said(ada, String(old._id), new Date());
    await appMongo.db.conversations.raw.updateOne(
      { _id: old._id },
      { $set: { companion: "retired" } },
    );
    const fresh = await ada.conversations.open(personaId);
    expect(String(fresh._id)).not.toBe(String(old._id));
    expect(
      await appMongo.db.conversations.raw.countDocuments({ _id: old._id }),
    ).toBe(1);
    await said(ada, String(fresh._id), new Date());
    const listed = await ada.conversations.list({ first: 50 });
    const ids = listed.edges.map((e) => String(e.node._id));
    expect(ids).toContain(String(fresh._id));
    expect(ids).not.toContain(String(old._id));
  });
});
