import { beforeAll, describe, expect, test } from "bun:test";
import type { ModelAdapter } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { framesOf } from "~/runs";
import { appMongo } from "../../config/db";
import { roomOf } from "./voice.rules";

const secret = "a-long-random-secret-the-agent-presents-0123456789";
const credential = { accepts: (bearer: string) => bearer === secret };

beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
});

// The model with a pause after each event.
function spaced(model: ModelAdapter, gapMs: number): ModelAdapter {
  if (gapMs === 0) return model;
  return {
    provider: model.provider,
    model: model.model,
    stream: async function* (req, signal) {
      for await (const event of model.stream(req, signal)) {
        yield event;
        await Bun.sleep(gapMs);
      }
    },
  };
}

// Reads the body until `count` deltas arrived: the run is then writing.
async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  marker: string,
  count: number,
) {
  let seen = "";
  while (reader && seen.split(marker).length - 1 < count) {
    const chunk = await reader.read();
    if (chunk.done) return;
    seen += new TextDecoder().decode(chunk.value);
  }
}

// A member with a conversation, the app answering with `script`, and the
// agent's POST of a turn (`room` the conversation's room by default).
async function setup(
  script: Parameters<typeof fakeModel>[0],
  options: {
    gap?: number;
    credential?: typeof credential | undefined;
    expired?: boolean;
    unstarted?: boolean;
  } = {},
) {
  const gap = options.gap ?? 0;
  const kit = authApp(undefined, {
    adapters: adaptersByModel({ [sonnet]: spaced(fakeModel(script), gap) }),
    ...("credential" in options
      ? options.credential && { brainCredential: options.credential }
      : { brainCredential: credential }),
  });
  const ada = await memberOf(kit);
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  const started = await ada.conversations.start({
    personaId: String(sage._id),
  });
  const room = String(started._id);
  const roomName = roomOf(room);
  if (!options.unstarted) {
    const now = Date.now();
    const owner = String(started.ownerId);
    await appMongo.as(owner).db.voiceSessions.upsert(
      { room: roomName },
      {
        conversationId: room,
        ownerId: owner,
        room: roomName,
        agentSessionId: "agent-1",
        language: "fr",
        voice: null,
        startedAt: new Date(now - 60_000),
        expiresAt: new Date(now + (options.expired ? -1_000 : 600_000)),
      },
    );
  }
  const post = (
    body: Record<string, unknown> = {},
    init: { bearer?: string | null; signal?: AbortSignal } = {},
  ) => {
    const { bearer = secret, signal } = init;
    return Promise.resolve(
      kit.app.fetch(
        new Request("https://api.ruxia.test/voice/brain", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(bearer !== null && { authorization: `Bearer ${bearer}` }),
          },
          body: JSON.stringify({
            session: "s-1",
            room: roomName,
            turn: 1,
            language: "fr",
            text: "Bonjour",
            ...body,
          }),
          ...(signal && { signal }),
        }),
      ),
    );
  };
  return { kit, ada, room, post };
}

const answer = [{ text: "Hello there, Ada", chunk: 4 }];
const long = "Hello there, Ada, how are you today";
// A reply that arrives in pieces: the model waits between its events, so a
// barge-in lands while the text is half written.
const slowReply = [
  { text: long, chunk: 4 },
  { text: "Ok", chunk: 4 },
];

describe("POST /voice/brain", () => {
  test("streams the persona's answer as delta events, then done", async () => {
    const { ada, post, room } = await setup(answer);
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const { frames } = framesOf(await response.text());
    expect(frames.at(-1)).toMatchObject({ event: "done" });
    const text = frames
      .filter((frame) => frame.event === "delta")
      .map((frame) => frame.data?.text)
      .join("");
    expect(text).toBe("Hello there, Ada");
    // The spoken turn is the member's message and the reply is the persona's.
    const runId = (
      await appMongo.db.conversations.raw.findOne({
        _id: new (await import("mongodb")).ObjectId(room),
      })
    )?.activeLeafId;
    await ada.runtime.settled(String(runId));
    expect(await ada.runMessages.ofRun(String(runId))).toMatchObject({
      status: "done",
      parts: [{ type: "text", text: "Hello there, Ada" }],
    });
  });

  test("an abort stops the run and keeps the text written so far", async () => {
    const { ada, post, room } = await setup(slowReply, { gap: 100 });
    const controller = new AbortController();
    const response = await post({}, { signal: controller.signal });
    const reader = response.body?.getReader();
    await readUntil(reader, "event: delta", 1);
    controller.abort();
    await reader?.cancel().catch(() => {});
    const { ObjectId } = await import("mongodb");
    const leaf = (
      await appMongo.db.conversations.raw.findOne({ _id: new ObjectId(room) })
    )?.activeLeafId;
    await ada.runtime.settled(String(leaf));
    const kept = await ada.runMessages.ofRun(String(leaf));
    expect(kept?.status).toBe("stopped");
    const first = kept?.parts[0];
    expect(first?.type).toBe("text");
    const text = first?.type === "text" ? first.text : "";
    expect(text.length).toBeGreaterThan(0);
    expect(long.startsWith(text)).toBe(true);
    expect(text).not.toBe(long);
    // The conversation is free for the next turn.
    const next = await post({ turn: 2, text: "Encore" });
    expect(next.status).toBe(200);
  });

  test("an interrupted turn cuts the stopped reply to what was heard", async () => {
    const { ada, post, room } = await setup(slowReply, { gap: 100 });
    const controller = new AbortController();
    const response = await post({}, { signal: controller.signal });
    const reader = response.body?.getReader();
    await readUntil(reader, "event: delta", 2);
    controller.abort();
    await reader?.cancel().catch(() => {});
    const next = await post({
      turn: 2,
      text: "Stop",
      interrupted: { turn: 1, heardText: "Hello" },
    });
    await next.text();
    const { ObjectId } = await import("mongodb");
    const messages = await appMongo.db.messages.raw
      .find({ conversationId: new ObjectId(room), role: "assistant" })
      .sort({ _id: 1 })
      .toArray();
    expect(messages[0]).toMatchObject({
      status: "stopped",
      parts: [{ type: "text", text: "Hello" }],
    });
    await ada.runtime.settled(String(messages[1]?._id));
  });

  test("refuses a room no voice session was started for", async () => {
    const { post } = await setup(answer, { unstarted: true });
    const response = await post();
    expect(response.status).toBe(404);
    expect((await response.json()).errors[0].extensions.code).toBe(
      "conversations.errors.not-found",
    );
  });

  test("an expired voice session is refused", async () => {
    const { post } = await setup(answer, { expired: true });
    expect((await post()).status).toBe(404);
  });

  test("an unknown room is 404", async () => {
    const { post } = await setup(answer);
    expect((await post({ room: roomOf("a".repeat(24)) })).status).toBe(404);
    expect((await post({ room: "not-a-room" })).status).toBe(404);
  });

  test("a bearer that is not the secret is 401", async () => {
    const { post } = await setup(answer);
    expect((await post({}, { bearer: "wrong" })).status).toBe(401);
    expect((await post({}, { bearer: null })).status).toBe(401);
  });

  test("a body that is not a turn is 400", async () => {
    const { post } = await setup(answer);
    expect((await post({ text: "   " })).status).toBe(400);
    expect((await post({ turn: "one" })).status).toBe(400);
  });

  test("without a configured secret the route is 503", async () => {
    const { post } = await setup(answer, { credential: undefined });
    const response = await post();
    expect(response.status).toBe(503);
    expect((await response.json()).errors[0].extensions.code).toBe(
      "voice.errors.unavailable",
    );
  });
});
