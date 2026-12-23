import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { ObjectId } from "mongodb";
import { roomsKit } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { pairKey } from "../social/social.rules";
import {
  type AssistantBrainPorts,
  CallAssistantBrain,
} from "./calls.assistant.brain.service";
import { ASSISTANT_TURNS_MAX } from "./calls.assistant.rules";

const rooms = roomsKit();
const owners: string[] = [];
const calls: string[] = [];

afterAll(async () => {
  await appMongo.db.personas.raw.deleteMany({ ownerId: { $in: owners } });
  await appMongo.db.callAssistantTurns.raw.deleteMany({
    callId: { $in: calls },
  });
  await rooms.cleanUp();
});

type Options = {
  optedOut?: string[];
  broke?: boolean;
  conversation?: boolean;
  writes?: boolean;
};

// A group call of two with an assistant called Iris, invited by the first.
async function kit(options: Options = {}) {
  const [a, b] = [rooms.member(), rooms.member()];
  owners.push(a, b);
  const personaId = String(
    (
      await appMongo.as(a).db.personas.create({
        name: "Iris",
        ownerId: a,
        type: "assistant",
        defaultModelId: "m",
      } as never)
    )._id,
  );
  const groupId = await rooms.group([a, b]);
  const started = await rooms.as(a).start(groupId, "AUDIO");
  const id = String(started.room._id);
  calls.push(id);
  await rooms.as(b).join(id);
  await appMongo.db.callRooms.raw.updateOne(
    { _id: new ObjectId(id) },
    {
      $set: {
        assistantPersonaId: personaId,
        assistantBy: a,
        assistantSessionId: "s-1",
        assistantWrites: options.writes ?? true,
        assistantTurns: 0,
      },
    },
  );
  const spent: unknown[] = [];
  const posted: unknown[] = [];
  const model = { provider: "test", providerModel: "m" } as never;
  const ports: AssistantBrainPorts = {
    mongo: appMongo,
    seal: (_, text) => `sealed:${text}`,
    unseal: (_, sealed) => sealed.slice(7),
    adapters: {
      adapterFor: () =>
        fakeModel([
          {
            text: "((elle réfléchit)) Vers midi.",
            usage: {
              inputTokens: 5,
              outputTokens: 2,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        ]),
    },
    inviter: () => ({
      models: {
        requireAvailable: async () => model,
        firstFiltered: async () => model,
      },
      withinBudget: async () => !options.broke,
      spend: async (_, usage) => {
        spent.push(usage);
      },
      group: async () => undefined,
      post: async (answer) => {
        posted.push(answer);
      },
      names: async (ids) =>
        ids.map((memberId) => ({ id: memberId, name: "A" })),
    }),
    optedOut: async () => new Set((options.optedOut ?? []).map(() => b)),
    now: () => new Date(),
    warn: () => {},
  };
  const brain = new CallAssistantBrain(ports);
  const body = (text: string, more: Record<string, unknown> = {}) => ({
    session: "s-1",
    room: `r-${id}`,
    turn: 1,
    language: "fr",
    text,
    speaker: `u-${b}`,
    ...more,
  });
  const answer = async (request: unknown) => {
    const { turn } = await brain.begin(request);
    let out = "";
    for await (const event of brain.stream(
      turn,
      new AbortController().signal,
    )) {
      out += JSON.stringify(event);
    }
    return { turn, out };
  };
  return { brain, body, answer, spent, posted, id, a, b };
}

describe("CallAssistantBrain", () => {
  test("answers who names it, charges the inviter, keeps and writes it", async () => {
    const k = await kit();
    const { turn, out } = await k.answer(k.body("Iris, à quelle heure ?"));
    expect(turn).not.toBeNull();
    expect(out).toContain("Vers midi.");
    expect(out).not.toContain("réfléchit");
    expect(k.spent).toHaveLength(1);
    expect(k.posted).toMatchObject([
      { callType: "ROOM", personaName: "Iris", text: "Vers midi." },
    ]);
    const kept = await appMongo.db.callAssistantTurns.findFirst({
      callId: k.id,
    });
    expect(kept).toMatchObject({
      speakerId: k.b,
      inviterId: k.a,
      said: "sealed:Iris, à quelle heure ?",
      answer: "sealed:Vers midi.",
    });
    // A follow-up of the same speaker needs no name.
    const next = await k.brain.begin(k.body("Et demain ?", { turn: 2 }));
    expect(next.turn).not.toBeNull();
  });

  test("answers in a 1:1 call and writes in the two members' 1:1", async () => {
    const k = await kit();
    const _id = new ObjectId();
    const room = await appMongo.db.callRooms.findById(new ObjectId(k.id));
    calls.push(String(_id));
    await appMongo.db.calls.raw.insertOne({
      _id,
      callerId: k.a,
      calleeId: k.b,
      state: "ACTIVE",
      assistantPersonaId: room?.assistantPersonaId ?? null,
      assistantBy: k.a,
      assistantSessionId: "s-1",
      assistantWrites: true,
      assistantTurns: 0,
    } as never);
    await k.answer({ ...k.body("Iris ?"), room: `c-${_id}` });
    expect(k.posted).toMatchObject([
      { callType: "CALL", conversationId: pairKey(k.a, k.b) },
    ]);
    await appMongo.db.calls.raw.deleteOne({ _id });
  });

  test("writes nothing with writing off", async () => {
    const k = await kit({ writes: false });
    await k.answer(k.body("Iris ?"));
    expect(k.posted).toEqual([]);
  });

  test("is silent for a stranger, an opted out, an unnamed or a broke turn", async () => {
    const plain = await kit();
    const silent = async (k: typeof plain, request: unknown) => {
      expect((await k.answer(request)).out).not.toContain("delta");
      expect(k.spent).toEqual([]);
    };
    await silent(
      plain,
      plain.body("Iris ?", { speaker: `u-${crypto.randomUUID()}` }),
    );
    await silent(plain, plain.body("On y va ?"));
    const out = await kit({ optedOut: ["speaker"] });
    await silent(out, out.body("Iris ?"));
    const broke = await kit({ broke: true });
    await silent(broke, broke.body("Iris ?"));
  });

  test("stops at the cap of turns", async () => {
    const k = await kit();
    await appMongo.db.callRooms.raw.updateOne(
      { _id: new ObjectId(k.id) },
      { $set: { assistantTurns: ASSISTANT_TURNS_MAX } },
    );
    expect((await k.brain.begin(k.body("Iris ?"))).turn).toBeNull();
  });

  test("another session or a body with no speaker is refused", async () => {
    const k = await kit();
    await expect(
      k.brain.begin(k.body("Iris ?", { session: "s-2" })),
    ).rejects.toMatchObject({
      extensions: { code: "conversations.errors.not-found" },
    });
    await expect(
      k.brain.begin(k.body("Iris ?", { speaker: undefined })),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });
});
