import { afterAll, describe, expect, test } from "bun:test";
import { codeOf, roomsKit } from "~/call-rooms";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { Throttled } from "../../limits/ports";
import { background } from "../../shared/background";
import { localDirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import {
  noWavix,
  type TranscriptionStart,
  type WavixPorts,
  WavixUnavailable,
} from "../voice/voice.wavix";
import { CallsService } from "./calls.service";
import { CallTranscriptionService } from "./calls.transcription.service";

const made: string[] = [];
const member = () => {
  const id = crypto.randomUUID();
  made.push(id);
  return id;
};
const kits: ReturnType<typeof roomsKit>[] = [];

afterAll(async () => {
  await appMongo.db.calls.raw.deleteMany({ callerId: { $in: made } });
  await appMongo.db.friendships.raw.deleteMany({ requesterId: { $in: made } });
  for (const rooms of kits) await rooms.cleanUp();
});

function kit(options: { down?: boolean; limited?: boolean } = {}) {
  const rooms = roomsKit();
  kits.push(rooms);
  const started: TranscriptionStart[] = [];
  const stopped: string[] = [];
  const wavix: WavixPorts = {
    ...noWavix,
    minter: {
      mint: async () => "agent",
      mintForTransports: async () => ({ webtransport: "wt", websocket: "ws" }),
    },
    relayUrl: (room) => `https://relay.test/${room}`,
    transcriber: {
      start: async (input) => {
        if (options.down) throw new WavixUnavailable("down");
        started.push(input);
        return { id: `s-${started.length}` };
      },
      stop: async (id) => {
        stopped.push(id);
      },
    },
  };
  const events = localDirectEvents();
  const work = background();
  const calls = (viewer: Viewer) =>
    new CallsService(
      {
        mongo: appMongo,
        wavix,
        graph: {
          blocked: async () => false,
          cards: async (_: string, ids: readonly string[]) =>
            ids.map((memberId) => ({
              memberId,
              handle: null,
              name: "Friend",
              bio: "",
              pictureUrl: null,
              relationship: "FRIEND" as const,
              requestId: null,
              handleChangeableAt: null,
            })),
        },
        events,
        notices: { publish: async () => {}, withdraw: async () => {} },
        limit: () => async () => {},
        summaries: { enqueue: async () => {} },
        now: () => new Date(),
      },
      viewer,
    );
  const as = (id: string) => {
    const viewer = { id, locale: "fr" } as Viewer;
    const service = new CallTranscriptionService(
      {
        mongo: appMongo,
        wavix,
        events,
        background: work,
        limit: () => async () => {
          if (options.limited) throw new Throttled("transcription-starts", 30);
        },
        now: () => new Date(),
        calls: calls(viewer),
        rooms: rooms.as(id),
      },
      viewer,
    );
    return { service, calls: calls(viewer), rooms: rooms.as(id) };
  };
  const answered = async () => {
    const [a, b] = [member(), member()];
    await appMongo.as(a).db.friendships.create({
      _id: pairKey(a, b),
      requesterId: a,
      addresseeId: b,
      status: "ACCEPTED",
    });
    const join = await as(a).calls.start(b, "AUDIO");
    const id = String(join.call._id);
    return { a, b, id };
  };
  return { as, answered, rooms, started, stopped, work };
}

describe("CallTranscriptionService", () => {
  test("a call is transcribed once, stopped by either party", async () => {
    const { as, answered, started, stopped, work } = kit();
    const { a, b, id } = await answered();
    expect(await codeOf(as(a).service.start(id))).toBe(
      "calls.errors.not-active",
    );
    await as(b).calls.answer(id);
    const on = await as(a).service.start(id);
    expect(on.transcriptionBy).toBe(a);
    expect(on.transcriberSessionId).toBe("s-1");
    expect((await as(b).service.start(id)).transcriptionBy).toBe(a);
    expect(started).toEqual([
      {
        token: "agent",
        relay: `https://relay.test/c-${id}`,
        room: `c-${id}`,
        listen: "all",
        language: "auto",
      },
    ]);
    expect((await as(b).service.stop(id)).transcriptionBy).toBeUndefined();
    await as(b).service.stop(id);
    await work.settled();
    expect(stopped).toEqual(["s-1"]);
  });

  test("hanging up stops the agent, and an ended call refuses", async () => {
    const { as, answered, stopped } = kit();
    const { a, b, id } = await answered();
    await as(b).calls.answer(id);
    await as(a).service.start(id);
    const over = await as(a).calls.end(id);
    expect(over.transcriptionBy).toBeUndefined();
    expect(stopped).toEqual(["s-1"]);
    expect(await codeOf(as(a).service.start(id))).toBe("calls.errors.ended");
  });

  test("an agent that cannot start leaves the call as it was", async () => {
    const { as, answered } = kit({ down: true });
    const { a, b, id } = await answered();
    await as(b).calls.answer(id);
    expect(await codeOf(as(a).service.start(id))).toBe(
      "calls.errors.transcription-unavailable",
    );
    expect((await as(a).calls.find(id)).transcriptionBy).toBeUndefined();
  });

  test("starts are limited, and another's call is not found", async () => {
    const { as, answered, started } = kit({ limited: true });
    const { a, b, id } = await answered();
    await as(b).calls.answer(id);
    expect(await codeOf(as(a).service.start(id))).toBe(
      "calls.errors.too-many-transcriptions",
    );
    expect(started).toEqual([]);
    const other = member();
    for (const attempt of [
      () => as(other).service.start(id),
      () => as(other).service.stop(id),
      () => as(other).service.setCaptions(id, "fr"),
    ]) {
      // Started one at a time: none may reject before it is awaited.
      expect(await codeOf(attempt())).toBe("calls.errors.not-found");
    }
  });

  test("captions are the viewer's own, in a known language or off", async () => {
    const { as, answered } = kit();
    const { a, id } = await answered();
    expect((await as(a).service.setCaptions(id, "fr")).captions).toEqual({
      [a]: "fr",
    });
    expect(await codeOf(as(a).service.setCaptions(id, "no language"))).toBe(
      "calls.errors.invalid-language",
    );
    expect((await as(a).service.setCaptions(id, null)).captions).toEqual({});
  });

  test("a group call: participants only, kept when the starter leaves", async () => {
    const { as, rooms, stopped, work } = kit();
    const [a, b, c] = [member(), member(), member()];
    const group = await rooms.group([a, b, c]);
    const join = await as(a).rooms.start(group, "AUDIO");
    const id = String(join.room._id);
    await as(b).rooms.join(id);
    expect(await codeOf(as(c).service.startRoom(id))).toBe(
      "calls.errors.not-participant",
    );
    expect((await as(a).service.startRoom(id)).transcriptionBy).toBe(a);
    const left = await as(a).rooms.leave(id);
    expect(left.transcriptionBy).toBe(a);
    expect((await as(b).service.setRoomCaptions(id, "en")).captions).toEqual({
      [b]: "en",
    });
    expect((await as(b).service.stopRoom(id)).transcriptionBy).toBeUndefined();
    await work.settled();
    expect(stopped).toEqual(["s-1"]);
    await as(b).service.startRoom(id);
    const over = await as(b).rooms.leave(id);
    expect(over.transcriptionBy).toBeUndefined();
    expect(rooms.stopped).toEqual(["s-2"]);
  });
});
