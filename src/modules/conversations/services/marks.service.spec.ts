import { beforeAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { appMongo } from "../../../config/db";

const kit = authApp();
const notFound = { extensions: { code: "conversations.errors.not-found" } };

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
});

type Member = Awaited<ReturnType<typeof memberOf>>;

// A listed conversation last written at `at`, read at `readAt`.
async function written(ada: Member, at: number, readAt: number | null) {
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  const started = await ada.conversations.start({
    personaId: String(sage._id),
  });
  await appMongo.db.conversations.raw.updateOne(
    { _id: started._id },
    {
      $set: {
        activeLeafId: started._id,
        lastMessageAt: new Date(at),
        lastReadAt: readAt === null ? null : new Date(readAt),
      },
    },
  );
  return String(started._id);
}

const ids = (page: { edges: { node: { _id: unknown } }[] }) =>
  page.edges.map((e) => String(e.node._id));

describe("MarksService", () => {
  test("markRead moves the read mark forward, never back", async () => {
    const ada = await memberOf(kit);
    const id = await written(ada, 5_000, 1_000);
    const read = await ada.marks.markRead(id);
    expect(read.lastReadAt?.getTime()).toBeGreaterThan(5_000);
    const first = read.lastReadAt;
    const again = await ada.marks.markRead(id);
    expect(again.lastReadAt?.getTime()).toBeGreaterThanOrEqual(
      first?.getTime() ?? 0,
    );
    expect(again.version).toBe(read.version);
  });

  test("setPinned pins and unpins, idempotently", async () => {
    const ada = await memberOf(kit);
    const id = await written(ada, 5_000, 6_000);
    expect((await ada.marks.setPinned(id, true)).pinned).toBe(true);
    expect((await ada.marks.setPinned(id, true)).pinned).toBe(true);
    expect((await ada.marks.setPinned(id, false)).pinned).toBe(false);
  });

  test("unreadCount counts the conversations written after their read mark", async () => {
    const ada = await memberOf(kit);
    await written(ada, 5_000, 1_000);
    await written(ada, 5_000, 9_000);
    await written(ada, 5_000, null);
    const unread = await written(ada, 7_000, 1_000);
    expect(await ada.marks.unreadCount()).toBe(2);
    await ada.marks.markRead(unread);
    expect(await ada.marks.unreadCount()).toBe(1);
  });

  test("unreadOnly narrows the list, and the cursor is bound to it", async () => {
    const ada = await memberOf(kit);
    const unread = await written(ada, 5_000, 1_000);
    await written(ada, 6_000, 9_000);
    const only = await ada.conversations.list({ filter: { unreadOnly: true } });
    expect(ids(only)).toEqual([unread]);
    expect(only.totalCount).toBe(1);
    const all = await ada.conversations.list({ first: 1 });
    await expect(
      ada.conversations.list({
        first: 1,
        after: all.pageInfo.endCursor,
        filter: { unreadOnly: true },
      }),
    ).rejects.toMatchObject({
      extensions: { code: "conversations.errors.invalid-cursor" },
    });
  });

  test("pinned conversations list first, then the others, across pages", async () => {
    const ada = await memberOf(kit);
    const oldest = await written(ada, 1_000, 9_000);
    const middle = await written(ada, 2_000, 9_000);
    const newest = await written(ada, 3_000, 9_000);
    await ada.marks.setPinned(oldest, true);
    await ada.marks.setPinned(middle, true);
    const page1 = await ada.conversations.list({ first: 1 });
    expect(ids(page1)).toEqual([middle]);
    const page2 = await ada.conversations.list({
      first: 2,
      after: page1.pageInfo.endCursor,
    });
    expect(ids(page2)).toEqual([oldest, newest]);
    expect(page2.pageInfo.hasNextPage).toBe(false);
    const whole = await ada.conversations.list({ first: 10 });
    expect(ids(whole)).toEqual([middle, oldest, newest]);
    expect(whole.totalCount).toBe(3);
    // A page that ends exactly on the last pinned one goes on to the rest.
    const exact = await ada.conversations.list({ first: 2 });
    expect(ids(exact)).toEqual([middle, oldest]);
    const rest = await ada.conversations.list({
      first: 2,
      after: exact.pageInfo.endCursor,
    });
    expect(ids(rest)).toEqual([newest]);
  });

  test("a cursor of neither segment is invalid", async () => {
    const ada = await memberOf(kit);
    await written(ada, 1_000, 9_000);
    await expect(
      ada.conversations.list({ after: "garbage" }),
    ).rejects.toMatchObject({
      extensions: { code: "conversations.errors.invalid-cursor" },
    });
  });

  test("another member cannot read, pin or count the marks of a conversation", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const id = await written(ada, 5_000, 1_000);
    await expect(bea.marks.markRead(id)).rejects.toMatchObject(notFound);
    await expect(bea.marks.setPinned(id, true)).rejects.toMatchObject(notFound);
    await expect(bea.marks.markRead("nope")).rejects.toMatchObject(notFound);
    expect(await bea.marks.unreadCount()).toBe(0);
    const stored = await appMongo.db.conversations.raw.findOne({
      _id: (await ada.conversations.find(id))._id,
    });
    expect(stored).toMatchObject({ pinned: false });
    expect(stored?.lastReadAt?.getTime()).toBe(1_000);
  });
});
