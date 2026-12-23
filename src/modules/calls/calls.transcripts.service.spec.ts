import { afterAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { codeOf } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { type DirectEvent, localDirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import {
  type HeardLine,
  TRANSCRIPT_SEGMENTS_MAX,
} from "./calls.transcripts.rules";
import { CallTranscriptsService } from "./calls.transcripts.service";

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

async function live() {
  const [a, b] = [member(), member()];
  const events = localDirectEvents();
  const heard: DirectEvent[] = [];
  void (async () => {
    for await (const event of events.subscribe(b, new AbortController().signal))
      heard.push(event);
  })();
  const warnings: string[] = [];
  const spoken: string[] = [];
  const told: HeardLine[] = [];
  const created = await appMongo.as(a).db.calls.create({
    callerId: a,
    calleeId: b,
    kind: "AUDIO",
    state: "ACTIVE",
    transcriptionBy: a,
    transcriberSessionId: "s-1",
    captions: { [b]: "en" },
  });
  const id = String(created._id);
  const service = new CallTranscriptsService({
    mongo: appMongo,
    events,
    seal: (context, text) => `sealed:${context}:${text}`,
    now: () => new Date(),
    warn: (message) => warnings.push(message),
    onLine: (line) => told.push(line),
    translator: { translate: (sentence) => spoken.push(sentence.segmentId) },
  });
  const sentence = (segment: string, more: object = {}) => ({
    session: "s-1",
    room: `c-${id}`,
    speaker: `u-${a}`,
    segment: Number(segment),
    language: "fr",
    text: "Bonjour",
    startMs: 0,
    endMs: 800,
    ...more,
  });
  return { a, b, id, service, sentence, heard, warnings, spoken, told };
}

describe("CallTranscriptsService", () => {
  test("a sentence is sealed, numbered, kept once and captioned", async () => {
    const { a, b, id, service, sentence, heard, told } = await live();
    const first = (await service.ingest(sentence("1"))) as { id: string };
    expect(await service.ingest(sentence("1"))).toEqual(first);
    await service.ingest(sentence("2"));
    // The assistant hears a sentence once, however often it is posted.
    expect(told.map((line) => line.text)).toEqual(["Bonjour", "Bonjour"]);
    expect(told[0]).toMatchObject({ lineId: first.id, speakerId: a });
    const kept = await appMongo.db.callTranscripts.findMany({
      filter: { callId: id },
      sort: { seq: 1 },
      limit: 10,
    });
    expect(kept.map((line) => line.seq)).toEqual([1, 2]);
    expect(kept[0]).toMatchObject({
      callType: "CALL",
      conversationId: pairKey(a, b),
      speakerId: a,
      text: `sealed:${first.id}:Bonjour`,
    });
    await Bun.sleep(10);
    const captions = heard.filter((event) => event.type === "caption");
    expect(captions).toHaveLength(2);
    expect(captions[0]).toMatchObject({
      segmentId: first.id,
      memberId: a,
      text: "Bonjour",
      translated: false,
    });
  });

  test("refuses what no transcribed call sent", async () => {
    const { service, sentence } = await live();
    expect(await codeOf(service.ingest({}))).toBe(
      "validation.errors.invalid-input",
    );
    for (const wrong of [
      { session: "other" },
      { room: "c-nothing" },
      { speaker: `u-${member()}` },
    ]) {
      expect(await codeOf(service.ingest(sentence("1", wrong)))).toBe(
        "calls.errors.not-found",
      );
    }
  });

  test("concurrent sentences never pass the cap", async () => {
    const { id, service, sentence, warnings, spoken } = await live();
    await appMongo.db.calls.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { transcriptSentences: TRANSCRIPT_SEGMENTS_MAX - 1 } },
    );
    const done = await Promise.all(
      ["1", "2", "3"].map((n) => service.ingest(sentence(n))),
    );
    expect(done.filter((one) => "id" in one)).toHaveLength(1);
    expect(warnings).toHaveLength(2);
    expect(spoken).toHaveLength(1);
    expect(await appMongo.db.callTranscripts.count({ callId: id })).toBe(1);
  });

  test("a retry takes no second place in the cap", async () => {
    const { id, service, sentence, spoken } = await live();
    await Promise.all([1, 2].map(() => service.ingest(sentence("1"))));
    const call = await appMongo.db.calls.findById(id);
    expect(call?.transcriptSentences).toBe(1);
    expect(spoken).toHaveLength(1);
  });

  test("a room whose group is gone keeps nothing", async () => {
    const { a, service, sentence } = await live();
    const room = await appMongo.db.callRooms.create({
      conversationId: crypto.randomUUID(),
      kind: "AUDIO",
      startedBy: a,
      present: [a],
      transcriptionBy: a,
      transcriberSessionId: "s-1",
    });
    const id = String(room._id);
    expect(
      await codeOf(service.ingest(sentence("1", { room: `r-${id}` }))),
    ).toBe("calls.errors.not-found");
    expect(await appMongo.db.callTranscripts.count({ callId: id })).toBe(0);
    await appMongo.db.callRooms.raw.deleteOne({ _id: room._id });
  });
});
