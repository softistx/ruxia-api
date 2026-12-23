import { afterAll, describe, expect, test } from "bun:test";
import { codeOf } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { type DirectEvent, localDirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import { TRANSCRIPT_SEGMENTS_MAX } from "./calls.transcripts.rules";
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
  });
  const sentence = (segment: string, more: object = {}) => ({
    session: "s-1",
    room: `c-${id}`,
    speaker: `u-${a}`,
    segment,
    language: "fr",
    text: "Bonjour",
    startMs: 0,
    endMs: 800,
    ...more,
  });
  return { a, b, id, service, sentence, heard, warnings };
}

describe("CallTranscriptsService", () => {
  test("a sentence is sealed, numbered, kept once and captioned", async () => {
    const { a, b, id, service, sentence, heard } = await live();
    const first = (await service.ingest(sentence("1"))) as { id: string };
    expect(await service.ingest(sentence("1"))).toEqual(first);
    await service.ingest(sentence("2"));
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

  test("a full transcript drops the sentence and says so", async () => {
    const { a, id, service, sentence, warnings } = await live();
    await appMongo.db.callTranscripts.raw.insertMany(
      Array.from({ length: TRANSCRIPT_SEGMENTS_MAX }, (_, seq) => ({
        callId: id,
        speakerId: a,
        sessionId: "s-0",
        segmentId: `${id}-${seq}`,
        seq,
        callType: "CALL",
        conversationId: "full",
        language: "fr",
        text: "x",
        startedAt: new Date(),
        translations: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      })) as never,
    );
    expect(await service.ingest(sentence("1"))).toEqual({ dropped: true });
    expect(warnings).toHaveLength(1);
  });
});
