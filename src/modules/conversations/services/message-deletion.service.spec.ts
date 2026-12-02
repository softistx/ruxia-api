import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Collection } from "mongodb";
import { adaptersByModel, stallingModel } from "~/ai";
import { authApp } from "~/auth";
import { ask, memberOf, scripted, sonnet, startedBy } from "~/conversations";
import { appMongo } from "../../../config/db";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
});

describe("MessageDeletionService", () => {
  test("deleting takes the message and its branch, moves the shown leaf to its parent, and a restore puts all back", async () => {
    const ada = await memberOf(kit, { adapters: scripted("a1", "a2") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Q1");
    const second = await ask(kit, ada, id, "Q2");
    const gone = await ada.deletion.delete(String(second.userMessage._id));
    expect(gone.deletedAt).toBeInstanceOf(Date);
    const shown = await ada.conversations.find(id);
    expect(shown.activeLeafId).toEqual(first.reply._id);
    const tree = await ada.messages.tree(shown);
    expect(tree.map((m) => String(m._id)).sort()).toEqual(
      [String(first.userMessage._id), String(first.reply._id)].sort(),
    );
    await expect(
      ada.messages.find(String(second.reply._id)),
    ).rejects.toMatchObject(refused("conversations.errors.message-not-found"));
    const back = await ada.deletion.restore(String(second.userMessage._id));
    expect(back.deletedAt).toBeNull();
    const again = await ada.conversations.find(id);
    expect(again.activeLeafId).toEqual(second.reply._id);
    expect((await ada.messages.tree(again)).length).toBe(4);
  });

  test("an answer can be deleted, and a branch not shown leaves the leaf alone", async () => {
    const ada = await memberOf(kit, { adapters: scripted("a1", "a2", "a3") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Q1");
    const edited = await ada.runs.edit(String(first.userMessage._id), "Q1b");
    await ada.runtime.settled(edited.runId);
    const before = await ada.conversations.find(id);
    expect(before.activeLeafId).toEqual(edited.reply._id);
    await ada.deletion.delete(String(first.reply._id));
    const after = await ada.conversations.find(id);
    expect(after.activeLeafId).toEqual(edited.reply._id);
    const restored = await ada.deletion.restore(String(first.reply._id));
    expect(restored.deletedAt).toBeNull();
    // The member chose another branch since: the leaf is not moved back.
    await ada.deletion.delete(String(edited.userMessage._id));
    await ada.branches.setActive(id, String(first.userMessage._id));
    await ada.deletion.restore(String(edited.userMessage._id));
    expect((await ada.conversations.find(id)).activeLeafId).toEqual(
      first.reply._id,
    );
  });

  test("deleted text is out of the context path and the search", async () => {
    const ada = await memberOf(kit, { adapters: scripted("a1") });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "zanzibarquartz");
    await ada.deletion.delete(String(first.userMessage._id));
    const conversation = await ada.conversations.find(id);
    expect(conversation.activeLeafId).toBeNull();
    expect(await ada.messages.path(conversation, first.reply._id)).toEqual([]);
    expect(
      (await ada.search.list({ filter: { search: "zanzibarquartz" } }))
        .totalCount,
    ).toBe(0);
  });

  test("a restore needs the parent live, and is expired past the window", async () => {
    let now = new Date();
    const ada = await memberOf(kit, {
      adapters: scripted("a1", "a2"),
      now: () => now,
    });
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Q1");
    const second = await ask(kit, ada, id, "Q2");
    await ada.deletion.delete(String(second.userMessage._id));
    await ada.deletion.delete(String(first.userMessage._id));
    await expect(
      ada.deletion.restore(String(second.userMessage._id)),
    ).rejects.toMatchObject(refused("conversations.errors.parent-deleted"));
    now = new Date(Date.now() + 31 * DAY);
    await expect(
      ada.deletion.restore(String(first.userMessage._id)),
    ).rejects.toMatchObject(
      refused("conversations.errors.message-restore-expired"),
    );
  });

  test("an unknown, malformed, foreign or deleted-conversation message is message-not-found", async () => {
    const ada = await memberOf(kit, { adapters: scripted("a1") });
    const bea = await memberOf(kit);
    const id = await startedBy(ada);
    const first = await ask(kit, ada, id, "Q1");
    const own = String(first.userMessage._id);
    for (const call of [
      () => ada.deletion.delete("nope"),
      () => bea.deletion.delete(own),
      () => bea.deletion.restore(own),
    ]) {
      await expect(call()).rejects.toMatchObject(
        refused("conversations.errors.message-not-found"),
      );
    }
    await ada.conversations.delete(id);
    await expect(ada.deletion.delete(own)).rejects.toMatchObject(
      refused("conversations.errors.message-not-found"),
    );
  });

  test("a delete and a restore are refused while an answer is being written", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({ [sonnet]: stallingModel() }),
    });
    const id = await startedBy(ada);
    const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
    await expect(
      ada.deletion.delete(String(sent.userMessage._id)),
    ).rejects.toMatchObject(refused("conversations.errors.run-in-progress"));
    await ada.runs.stop(sent.runId);
    const done = await ada.deletion.delete(String(sent.userMessage._id));
    expect(done.deletedAt).toBeInstanceOf(Date);
  });

  test("a delete that fails halfway leaves the leaf and the branch as they were", async () => {
    const ada = await memberOf(kit, { adapters: scripted("a1", "a2") });
    const id = await startedBy(ada);
    await ask(kit, ada, id, "Q1");
    const second = await ask(kit, ada, id, "Q2");
    const original = Collection.prototype.updateMany;
    // The leaf write comes first; the branch write then fails.
    const spy = spyOn(Collection.prototype, "updateMany").mockImplementation(
      function (
        this: Collection,
        ...args: Parameters<Collection["updateMany"]>
      ) {
        if (this.collectionName === "messages") {
          throw new Error("disk full");
        }
        return original.apply(this, args);
      } as typeof original,
    );
    try {
      await expect(
        ada.deletion.delete(String(second.userMessage._id)),
      ).rejects.toThrow("disk full");
    } finally {
      spy.mockRestore();
    }
    const shown = await ada.conversations.find(id);
    expect(shown.activeLeafId).toEqual(second.reply._id);
    expect((await ada.messages.tree(shown)).length).toBe(4);
  });
});
