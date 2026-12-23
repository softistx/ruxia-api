import { afterAll, describe, expect, test } from "bun:test";
import { roomsKit } from "~/call-rooms";
import { appMongo } from "../../../config/db";
import { localDirectEvents } from "../direct.events";
import { pairKey } from "../social.rules";
import {
  type CallSummaryPost,
  CallSummaryPosts,
} from "./call-summary-posts.service";

const rooms = roomsKit();
const calls: string[] = [];
afterAll(async () => {
  await appMongo.db.directMessages.raw.deleteMany({
    "call.callId": { $in: calls },
  } as never);
  await rooms.cleanUp();
});

function kit() {
  const events = localDirectEvents();
  const published: [string, unknown][] = [];
  const posts = new CallSummaryPosts({
    mongo: appMongo,
    seal: (id, text) => `sealed:${id}:${text}`,
    events: {
      ...events,
      publish: async (to, event) => {
        published.push([to, event]);
      },
    },
    now: () => new Date(),
  });
  return { posts, published };
}

const input = (over: Partial<CallSummaryPost>): CallSummaryPost => {
  const callId = crypto.randomUUID();
  calls.push(callId);
  return {
    callId,
    callType: "CALL",
    conversationId: "",
    senderId: "",
    parties: [],
    startedAt: new Date(),
    endedAt: new Date(),
    summary: "Vu.",
    ...over,
  };
};

const message = (callId: string) =>
  appMongo.db.directMessages.findFirst({ "call.callId": callId } as never);

describe("CallSummaryPosts", () => {
  test("posts once in the pair's conversation, sealed, both told", async () => {
    const { posts, published } = kit();
    const [a, b] = [rooms.member(), rooms.member()];
    const call = input({
      conversationId: pairKey(a, b),
      senderId: a,
      parties: [a, b],
    });
    expect(await posts.has(call.callId)).toBeFalse();
    expect(await posts.post(call)).toBeTrue();
    expect(await posts.post(call)).toBeFalse();
    expect(await posts.has(call.callId)).toBeTrue();
    const kept = await message(call.callId);
    expect(kept).toMatchObject({ kind: "CALL_SUMMARY", senderId: a });
    expect(kept?.body).toBe(`sealed:${String(kept?._id)}:Vu.`);
    expect(
      await appMongo.db.directConversations.findById(pairKey(a, b)),
    ).toMatchObject({ lastMessageId: String(kept?._id) });
    expect(published.map(([to]) => to).sort()).toEqual([a, b].sort());
  });

  test("posts in a group and in a channel, with no text without a summary", async () => {
    const { posts, published } = kit();
    const [a, b] = [rooms.member(), rooms.member()];
    const group = await rooms.group([a, b]);
    const channel = await rooms.channel([a, b]);
    for (const conversationId of [group, channel.id]) {
      const call = input({
        callType: "ROOM",
        conversationId,
        senderId: a,
        summary: null,
      });
      expect(await posts.post(call)).toBeTrue();
      expect((await message(call.callId))?.body).toBe("");
    }
    expect(published).toHaveLength(4);
    expect(
      (await appMongo.db.cercleChannels.findById(channel.id))?.lastMessageId,
    ).toBeString();
  });

  test("resumes a post cut short, and knows a disappearing one", async () => {
    const { posts, published } = kit();
    const [a, b] = [rooms.member(), rooms.member()];
    const call = input({
      conversationId: pairKey(a, b),
      senderId: a,
      parties: [a, b],
    });
    expect(await posts.resume(call)).toBeFalse();
    expect(await posts.disappearing(call)).toBeFalse();
    await posts.post(call);
    await appMongo.db.directConversations.raw.updateOne(
      { _id: pairKey(a, b) } as never,
      { $set: { lastMessageAt: null, lastMessageId: null } },
    );
    published.length = 0;
    expect(await posts.resume(call)).toBeTrue();
    expect(
      await appMongo.db.directConversations.findById(pairKey(a, b)),
    ).toMatchObject({
      lastMessageId: String((await message(call.callId))?._id),
    });
    expect(published).toHaveLength(2);
    await appMongo.db.directConversations.raw.updateOne(
      { _id: pairKey(a, b) } as never,
      { $set: { ephemeral: "DAY" } },
    );
    expect(await posts.disappearing(call)).toBeTrue();
  });

  test("a conversation that is gone gets nothing", async () => {
    const { posts } = kit();
    const call = input({
      callType: "ROOM",
      conversationId: "000000000000000000000000",
      senderId: rooms.member(),
    });
    expect(await posts.post(call)).toBeFalse();
  });

  test("empties or takes away the summaries of some calls", async () => {
    const { posts } = kit();
    const [a, b] = [rooms.member(), rooms.member()];
    const call = input({
      conversationId: pairKey(a, b),
      senderId: a,
      parties: [a, b],
    });
    await posts.post(call);
    await posts.unsummarize([call.callId]);
    expect((await message(call.callId))?.body).toBe("");
    await posts.forget([call.callId]);
    expect(await posts.has(call.callId)).toBeFalse();
  });
});
