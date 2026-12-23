import { afterAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { codeOf } from "~/call-rooms";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { background } from "../../shared/background";
import { type DirectEvent, localDirectEvents } from "../social/direct.events";
import { aiBudget } from "../social/social.errors";
import {
  CallCaptionsService,
  CaptionTranslator,
  type SpokenSentence,
} from "./calls.captions.service";
import { callNotFound } from "./calls.errors";

const callIds: string[] = [];
const speaker = crypto.randomUUID();
const groupIds: string[] = [];
const pairIds: string[] = [];

afterAll(async () => {
  await appMongo.db.callTranscripts.raw.deleteMany({
    callId: { $in: callIds },
  });
  await appMongo.db.groups.raw.deleteMany({ _id: { $in: groupIds } });
  await appMongo.db.directConversations.raw.deleteMany({
    _id: { $in: pairIds },
  });
});

const seal = (context: string, text: string) => `${context}|${text}`;
const unseal = (context: string, sealed: string) =>
  sealed.startsWith(`${context}|`) ? sealed.slice(context.length + 1) : null;

async function kept(callId: string, seq = 1) {
  callIds.push(callId);
  const _id = new ObjectId();
  await appMongo.db.callTranscripts.create({
    _id,
    callId,
    callType: "CALL",
    conversationId: "pair",
    speakerId: speaker,
    seq,
    sessionId: "s",
    segmentId: String(_id),
    language: "fr",
    text: seal(String(_id), `Bonjour ${seq}`),
    startedAt: new Date(seq),
  });
  return String(_id);
}

const spoken = (
  segmentId: string,
  captions: Record<string, string>,
  more: Partial<SpokenSentence> = {},
): SpokenSentence => ({
  segmentId,
  callId: "call",
  callType: "CALL",
  conversationId: "pair",
  speakerId: speaker,
  language: "fr",
  text: "Bonjour",
  participants: Object.keys(captions),
  captions,
  ...more,
});

// The translator over a fake model that answers `[language] text`.
function translator(
  options: { refused?: boolean; broke?: string[]; answer?: string } = {},
) {
  const events = localDirectEvents();
  const asked: { requesterId: string; adultsOnly: boolean }[] = [];
  const jobs = background(() => {});
  const service = new CaptionTranslator({
    mongo: appMongo,
    events,
    seal,
    runner: {
      run: async ({ requesterId, adultsOnly, system, user }) => {
        asked.push({ requesterId, adultsOnly });
        if (options.broke?.includes(requesterId)) throw aiBudget();
        if (options.answer !== undefined) return options.answer;
        const { items } = JSON.parse(user) as { items: { id: string }[] };
        const language = system.includes("Spanish") ? "es" : "en";
        return JSON.stringify({
          items: items.map(({ id }) => ({ id, text: `[${language}] Hello` })),
        });
      },
    },
    optedOut: async (ids) => new Set(options.refused ? ids : []),
    background: jobs,
    now: () => new Date(),
  });
  const hear = (id: string) => {
    const heard: DirectEvent[] = [];
    void (async () => {
      for await (const event of events.subscribe(
        id,
        new AbortController().signal,
      ))
        heard.push(event);
    })();
    return heard;
  };
  const run = async (sentence: SpokenSentence) => {
    service.translate(sentence);
    await jobs.settled();
    await Bun.sleep(10);
  };
  return { run, hear, asked };
}

const translationsOf = async (id: string) =>
  (await appMongo.db.callTranscripts.findById(id))?.translations;

describe("CaptionTranslator", () => {
  test("asks once per language and pushes to its readers only", async () => {
    const id = await kept(crypto.randomUUID());
    const { run, hear, asked } = translator();
    const [fr, en, en2, es] = ["fr", "en", "en2", "es"].map(hear);
    await run(spoken(id, { fr: "fr", en: "en", en2: "en", es: "es" }));
    expect(asked.map((one) => one.requesterId).sort()).toEqual(["en", "es"]);
    expect(await translationsOf(id)).toEqual({
      en: `${id}:en|[en] Hello`,
      es: `${id}:es|[es] Hello`,
    });
    expect(fr).toHaveLength(0);
    for (const heard of [en, en2]) {
      expect(heard).toHaveLength(1);
      expect(heard?.[0]).toMatchObject({
        type: "caption",
        segmentId: id,
        language: "en",
        translated: true,
        text: "[en] Hello",
      });
    }
    expect(es?.[0]?.text).toBe("[es] Hello");
  });

  test("a speaker who refused the processing is never translated", async () => {
    const id = await kept(crypto.randomUUID());
    const { run, asked } = translator({ refused: true });
    await run(spoken(id, { en: "en" }));
    expect(asked).toHaveLength(0);
    expect(await translationsOf(id)).toEqual({});
  });

  test("the first reader within budget pays", async () => {
    const id = await kept(crypto.randomUUID());
    const { run, asked } = translator({ broke: ["one"] });
    await run(spoken(id, { one: "en", two: "en", three: "en" }));
    expect(asked.map((one) => one.requesterId)).toEqual(["one", "two"]);
    expect(await translationsOf(id)).toHaveProperty("en");
  });

  test("nobody within budget, or no usable answer: it stays as said", async () => {
    const id = await kept(crypto.randomUUID());
    for (const fake of [
      translator({ broke: ["one"] }),
      translator({ answer: "no" }),
    ]) {
      const heard = fake.hear("one");
      await fake.run(spoken(id, { one: "en" }));
      expect(heard).toHaveLength(0);
    }
    expect(await translationsOf(id)).toEqual({});
  });

  test("an 18+ group's call says so to the runner", async () => {
    const conversationId = crypto.randomUUID();
    groupIds.push(conversationId);
    await appMongo.db.groups.raw.insertOne(
      {
        _id: conversationId,
        adultsOnly: true,
      } as never,
      { bypassDocumentValidation: true },
    );
    const id = await kept(crypto.randomUUID());
    const { run, asked } = translator();
    await run(spoken(id, { en: "en" }, { callType: "ROOM", conversationId }));
    expect(asked[0]?.adultsOnly).toBe(true);
  });

  test("no model reads a disappearing conversation, or one that is gone", async () => {
    const [group, pair] = [crypto.randomUUID(), crypto.randomUUID()];
    groupIds.push(group);
    pairIds.push(pair);
    for (const [collection, _id] of [
      [appMongo.db.groups, group],
      [appMongo.db.directConversations, pair],
    ] as const) {
      await collection.raw.insertOne({ _id, ephemeral: "DAY" } as never, {
        bypassDocumentValidation: true,
      });
    }
    const id = await kept(crypto.randomUUID());
    const { run, asked } = translator();
    const room = { callType: "ROOM" as const, conversationId: group };
    await run(spoken(id, { en: "en" }, room));
    await run(spoken(id, { en: "en" }, { conversationId: pair }));
    await run(
      spoken(id, { en: "en" }, { ...room, conversationId: "000000000000" }),
    );
    expect(asked).toEqual([]);
    expect(await translationsOf(id)).toEqual({});
  });

  test("a sentence purged meanwhile is not pushed", async () => {
    const { run, hear } = translator();
    const heard = hear("en");
    await run(spoken(String(new ObjectId()), { en: "en" }));
    expect(heard).toHaveLength(0);
  });
});

describe("CallCaptionsService", () => {
  const me = { id: "me" } as Viewer;
  const service = (
    call: Record<string, string> | null,
    present: string[] = [],
  ) =>
    new CallCaptionsService(
      {
        mongo: appMongo,
        unseal,
        calls: {
          find: async () => {
            if (!call) throw callNotFound();
            return { captions: call } as never;
          },
        },
        rooms: {
          find: async () => ({ present, captions: {} }) as never,
        },
      },
      me,
    );

  test("the last sentences, oldest first, from what was kept", async () => {
    const callId = crypto.randomUUID();
    for (const seq of [1, 2, 3]) await kept(callId, seq);
    const last = await service({ me: "en" }).list(callId, null, 2);
    expect(last.map((line) => line.text)).toEqual(["Bonjour 2", "Bonjour 3"]);
    expect(last[0]?.translated).toBe(false);
  });

  test("in the viewer's caption language when a translation was kept", async () => {
    const callId = crypto.randomUUID();
    const id = await kept(callId);
    await appMongo.db.callTranscripts.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { "translations.en": seal(`${id}:en`, "Hello") } },
    );
    expect(await service({ me: "en" }).list(callId, null, 30)).toMatchObject([
      { text: "Hello", translated: true },
    ]);
    expect(await service({ me: "en" }).list(callId, "fr", 30)).toMatchObject([
      { text: "Bonjour 1", translated: false },
    ]);
  });

  test("a group call is read by those in it", async () => {
    const callId = crypto.randomUUID();
    await kept(callId);
    expect(await service(null, ["me"]).list(callId, null, 30)).toHaveLength(1);
    expect(await codeOf(service(null, ["other"]).list(callId, null, 30))).toBe(
      "calls.errors.not-found",
    );
  });

  test("refuses a language that is no tag", async () => {
    expect(await codeOf(service({}).list("x", "not a language", 30))).toBe(
      "calls.errors.invalid-language",
    );
  });
});
