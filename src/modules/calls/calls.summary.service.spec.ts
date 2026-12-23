import { afterAll, describe, expect, test } from "bun:test";
import { appMongo } from "../../config/db";
import type { CallSummaryPost } from "../social/services/call-summary-posts.service";
import { aiBudget } from "../social/social.errors";
import { pairKey } from "../social/social.rules";
import {
  CallSummaries,
  type CallSummariesPorts,
  CallTranscriptLines,
} from "./calls.summary.service";

const made: string[] = [];
const member = () => {
  const id = crypto.randomUUID();
  made.push(id);
  return id;
};
afterAll(async () => {
  await appMongo.db.calls.raw.deleteMany({ callerId: { $in: made } });
  await appMongo.db.callTranscripts.raw.deleteMany({
    speakerId: { $in: made },
  });
});

const lines = new CallTranscriptLines({
  mongo: appMongo,
  unseal: (_, sealed) => (sealed === "broken" ? null : sealed),
  names: async (ids) => ids.map((id) => ({ id, name: `n-${id.slice(0, 4)}` })),
});

// An ended call of two, with what each said in order.
async function ended(said: [0 | 1, string][]) {
  const [a, b] = [member(), member()];
  const call = await appMongo.as(a).db.calls.create({
    callerId: a,
    calleeId: b,
    kind: "AUDIO",
    state: "ENDED",
    answeredAt: new Date(),
    endedAt: new Date(),
  });
  const callId = String(call._id);
  for (const [index, [who, text]] of said.entries()) {
    const speakerId = who === 0 ? a : b;
    await appMongo.as(speakerId).db.callTranscripts.create({
      callId,
      callType: "CALL",
      conversationId: pairKey(a, b),
      speakerId,
      seq: index + 1,
      sessionId: "s",
      segmentId: String(index),
      language: "fr",
      text,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
  }
  return { a, b, callId };
}

function kit(over: Partial<CallSummariesPorts> = {}) {
  const posted: CallSummaryPost[] = [];
  const asked: { requesterId: string; user: string }[] = [];
  const warned: string[] = [];
  const summaries = new CallSummaries({
    mongo: appMongo,
    lines,
    posts: {
      resume: async () => false,
      disappearing: async () => false,
      post: async (input) => {
        posted.push(input);
        return true;
      },
    },
    runner: {
      run: async (input) => {
        asked.push(input);
        return "Résumé.";
      },
    },
    optedOut: async () => new Set(),
    warn: (message) => warned.push(message),
    ...over,
  });
  return { summaries, posted, asked, warned };
}

describe("CallTranscriptLines", () => {
  test("in order, with names; an unreadable line is left out", async () => {
    const { a, b, callId } = await ended([
      [0, "un"],
      [1, "broken"],
      [1, "deux"],
    ]);
    expect((await lines.of(callId)).map((l) => [l.speakerId, l.text])).toEqual([
      [a, "un"],
      [b, "deux"],
    ]);
    expect((await lines.of(callId))[0]?.speaker).toBe(`n-${a.slice(0, 4)}`);
    expect(await lines.of("none")).toEqual([]);
  });
});

describe("CallSummaries", () => {
  test("summarises an ended call, billed to who rang", async () => {
    const { a, b, callId } = await ended([
      [0, "on se voit lundi"],
      [1, "d'accord"],
    ]);
    const { summaries, posted, asked } = kit();
    await summaries.write({ callId, callType: "CALL" });
    expect(posted[0]).toMatchObject({
      callId,
      conversationId: pairKey(a, b),
      senderId: a,
      summary: "Résumé.",
    });
    expect(asked[0]?.requesterId).toBe(a);
    expect(asked[0]?.user).toContain("on se voit lundi");
  });

  test("the other pays when the first one's budget is spent", async () => {
    const { b, callId } = await ended([[1, "oui"]]);
    const tried: string[] = [];
    const { summaries, posted } = kit({
      runner: {
        run: async ({ requesterId }) => {
          tried.push(requesterId);
          if (requesterId !== b) throw aiBudget();
          return "Ok.";
        },
      },
    });
    await summaries.write({ callId, callType: "CALL" });
    expect(tried).toHaveLength(2);
    expect(posted[0]?.summary).toBe("Ok.");
  });

  test("a model that fails still posts, with no summary", async () => {
    const { callId } = await ended([[0, "secret"]]);
    const { summaries, posted, warned } = kit({
      runner: {
        run: async () => {
          throw new Error("secret");
        },
      },
    });
    await summaries.write({ callId, callType: "CALL" });
    expect(posted[0]?.summary).toBeNull();
    expect(warned).toEqual(["call summary failed: Error"]);
  });

  test("what an opted-out member said is not sent to the model", async () => {
    const { a, b, callId } = await ended([
      [0, "à moi"],
      [1, "à toi"],
    ]);
    const first = kit({ optedOut: async () => new Set([a]) });
    await first.summaries.write({ callId, callType: "CALL" });
    expect(first.asked[0]?.requesterId).toBe(b);
    expect(first.asked[0]?.user).not.toContain("à moi");
    const none = kit({ optedOut: async () => new Set([a, b]) });
    await none.summaries.write({ callId, callType: "CALL" });
    expect(none.asked).toEqual([]);
    expect(none.posted[0]?.summary).toBeNull();
  });

  test("the transcript stops expiring only once the message is posted", async () => {
    const { callId } = await ended([
      [0, "un"],
      [1, "deux"],
    ]);
    const expiring = () =>
      appMongo.db.callTranscripts.count({
        callId,
        expiresAt: { $ne: null },
      });
    const gone = kit({
      posts: {
        resume: async () => false,
        disappearing: async () => false,
        post: async () => false,
      },
    });
    await gone.summaries.write({ callId, callType: "CALL" });
    expect(await expiring()).toBe(2);
    await kit().summaries.write({ callId, callType: "CALL" });
    expect(await expiring()).toBe(0);
  });

  test("no model reads a call of a disappearing conversation", async () => {
    const { callId } = await ended([[0, "secret"]]);
    const posted: CallSummaryPost[] = [];
    const { summaries, asked } = kit({
      posts: {
        resume: async () => false,
        disappearing: async () => true,
        post: async (input) => {
          posted.push(input);
          return true;
        },
      },
    });
    await summaries.write({ callId, callType: "CALL" });
    expect(asked).toEqual([]);
    expect(posted[0]?.summary).toBeNull();
  });

  test("nothing for a call that is live, silent or already summarised", async () => {
    const { summaries, posted } = kit();
    const silent = await ended([]);
    await summaries.write({ callId: silent.callId, callType: "CALL" });
    await summaries.write({
      callId: "000000000000000000000000",
      callType: "ROOM",
    });
    const done = kit({
      posts: {
        resume: async () => true,
        disappearing: async () => false,
        post: async () => true,
      },
    });
    const call = await ended([[0, "x"]]);
    await done.summaries.write({ callId: call.callId, callType: "CALL" });
    expect([...posted, ...done.asked]).toEqual([]);
  });
});
