import { beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { adaptersByModel, stallingModel } from "~/ai";
import { authApp } from "~/auth";
import { ask, memberOf, scripted, sonnet } from "~/conversations";
import { makePersona } from "~/personas";
import { countingThrottle } from "~/throttle";
import { appMongo } from "../../../config/db";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
});

type Member = Awaited<ReturnType<typeof memberOf>>;

const companion = (ada: Member) =>
  makePersona(ada.personas, {
    name: "Lia",
    type: "COMPANION",
    defaultModelId: sonnet,
  });

const memberWith = (...texts: string[]) =>
  memberOf(kit, { adapters: scripted(...texts) });

describe("CompanionService: reset", () => {
  test("erases the messages, the memory, the pins and the scene, then keeps one fresh thread", async () => {
    const ada = await memberWith("Hello back");
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const thread = await ada.conversations.open(personaId);
    const id = String(thread._id);
    await ask(kit, ada, id, "Hello");
    await ada.memory.add(personaId, "Likes tea", "user");
    await appMongo.db.conversations.raw.updateOne(
      { _id: thread._id },
      { $set: { pinned: true, scenario: "A rainy cafe" } },
    );

    const fresh = await ada.companion.reset(personaId, null);

    expect(String(fresh._id)).toBe(id);
    expect(fresh).toMatchObject({
      title: null,
      pinned: false,
      scenario: null,
      activeLeafId: null,
      activeRunId: null,
    });
    expect(
      await appMongo.db.messages.raw.countDocuments({
        conversationId: thread._id,
      }),
    ).toBe(0);
    expect(await ada.memory.list(personaId)).toHaveLength(0);
    expect(String((await ada.conversations.open(personaId))._id)).toBe(id);
  });

  test("a new scenario starts the thread on a new scene", async () => {
    const ada = await memberWith();
    const lia = await companion(ada);
    const fresh = await ada.companion.reset(
      String(lia._id),
      "  On a night train  ",
    );
    expect(fresh.scenario).toBe("On a night train");
  });

  test("another member's thread and memory are untouched", async () => {
    const ada = await memberWith();
    const bea = await memberWith();
    const team = await makePersona(ada.personas, {
      name: "Shared",
      type: "COMPANION",
      visibility: "TEAM",
      defaultModelId: sonnet,
    });
    const personaId = String(team._id);
    const theirs = await bea.conversations.open(personaId);
    await bea.memory.add(personaId, "Bea's secret", "user");
    await ada.conversations.open(personaId);
    await ada.memory.add(personaId, "Ada's fact", "user");

    await ada.companion.reset(personaId, null);

    expect(await ada.memory.list(personaId)).toHaveLength(0);
    expect(await bea.memory.list(personaId)).toHaveLength(1);
    expect(String((await bea.conversations.open(personaId))._id)).toBe(
      String(theirs._id),
    );
  });

  test("a run in progress refuses the reset and nothing is erased", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({ [sonnet]: stallingModel() }),
    });
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const thread = await ada.conversations.open(personaId);
    await ada.memory.add(personaId, "Kept", "user");
    const sent = await ada.runs.send({
      conversationId: String(thread._id),
      text: "Hi",
    });
    await expect(ada.companion.reset(personaId, null)).rejects.toMatchObject(
      refused("conversations.errors.run-in-progress"),
    );
    expect(await ada.memory.list(personaId)).toHaveLength(1);
    await ada.runs.stop(sent.runId);
    await ada.companion.reset(personaId, null);
    expect(await ada.memory.list(personaId)).toHaveLength(0);
  });

  test("a send committing right after the reset's write survives, with no backdating", async () => {
    let late: ObjectId | undefined;
    let thread: ObjectId | undefined;
    const ada = await memberOf(kit, {
      adapters: scripted("Hello back"),
      // The send lands between the reset's write and its erasure.
      erasure: (real) => ({
        snapshot: (id) => real.snapshot(id),
        erase: async (id, only) => {
          if (only !== undefined && thread !== undefined) {
            late = new ObjectId();
            const model = await appMongo.db.messages.raw.findOne({
              conversationId: thread,
            });
            if (!model) throw new Error("no message to copy");
            await appMongo.db.messages.raw.insertOne({
              ...model,
              _id: late,
              createdAt: new Date(0),
            });
          }
          await real.erase(id, only);
        },
      }),
    });
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const opened = await ada.conversations.open(personaId);
    thread = opened._id;
    await ask(kit, ada, String(opened._id), "Hello");
    await ada.companion.reset(personaId, null);
    const left = await appMongo.db.messages.raw
      .find({ conversationId: opened._id })
      .toArray();
    expect(left.map((m) => m._id)).toEqual([late as ObjectId]);
  });

  test("a thread that vanished during the reset is not-found, not run-in-progress", async () => {
    const ada = await memberWith("Hello back");
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const thread = await ada.conversations.open(personaId);
    const real = ada.companion as unknown as {
      erasure: { snapshot(id: ObjectId): Promise<unknown> };
    };
    const snapshot = real.erasure.snapshot.bind(real.erasure);
    real.erasure.snapshot = async (id) => {
      const held = await snapshot(id);
      await appMongo.db.conversations.raw.deleteOne({ _id: thread._id });
      return held;
    };
    await expect(ada.companion.reset(personaId, null)).rejects.toMatchObject(
      refused("conversations.errors.not-found"),
    );
  });

  test("the member's retired threads of the persona are erased too", async () => {
    const ada = await memberWith();
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const old = await ada.conversations.open(personaId);
    await appMongo.db.conversations.raw.updateOne(
      { _id: old._id },
      { $set: { companion: "retired" } },
    );
    const fresh = await ada.conversations.open(personaId);
    await ada.companion.reset(personaId, null);
    expect(
      await appMongo.db.conversations.raw.countDocuments({ _id: old._id }),
    ).toBe(0);
    expect(
      await appMongo.db.conversations.raw.countDocuments({ _id: fresh._id }),
    ).toBe(1);
  });

  test("the member's older plain threads of the persona are erased too", async () => {
    const ada = await memberWith();
    const lia = await companion(ada);
    const personaId = String(lia._id);
    const plain = await ada.conversations.open(personaId);
    // Started while the persona was an assistant: a plain thread.
    await appMongo.db.conversations.raw.updateOne(
      { _id: plain._id },
      { $set: { companion: null } },
    );
    const fresh = await ada.conversations.open(personaId);
    expect(String(fresh._id)).not.toBe(String(plain._id));
    await ada.companion.reset(personaId, null);
    expect(
      await appMongo.db.conversations.raw.countDocuments({ _id: plain._id }),
    ).toBe(0);
    expect(
      await appMongo.db.conversations.raw.countDocuments({ _id: fresh._id }),
    ).toBe(1);
  });

  test("an assistant is refused with not-a-companion", async () => {
    const ada = await memberWith();
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
    });
    await expect(
      ada.companion.reset(String(sage._id), null),
    ).rejects.toMatchObject(refused("conversations.errors.not-a-companion"));
  });

  test("a persona that is not found is refused", async () => {
    const ada = await memberWith();
    await expect(
      ada.companion.reset("000000000000000000000000", null),
    ).rejects.toMatchObject(refused("personas.errors.not-found"));
  });

  test("past the limit it is refused with too-many-resets, before anything is erased", async () => {
    const throttle = countingThrottle({ after: 1 });
    const ada = await memberOf(kit, { resets: throttle.resets });
    const lia = await companion(ada);
    const personaId = String(lia._id);
    await ada.memory.add(personaId, "Kept", "user");
    await ada.conversations.open(personaId);
    await ada.companion.reset(personaId, null);
    await ada.memory.add(personaId, "Kept", "user");
    await expect(ada.companion.reset(personaId, null)).rejects.toMatchObject(
      refused("conversations.errors.too-many-resets"),
    );
    expect(await ada.memory.list(personaId)).toHaveLength(1);
  });
});
