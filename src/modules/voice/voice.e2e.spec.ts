import { describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { ask, memberOf, scripted, startedBy } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { memoryBucket } from "~/media";
import { countingThrottle } from "~/throttle";
import { appMongo } from "../../config/db";
import { TranscribeGate } from "./voice.gate";
import type { VoicePorts } from "./voice.integrity";
import { VoiceUnavailable } from "./voice.integrity";
import { CLIP_TTL_MS, MAX_CLIPS, SLOW_SECONDS } from "./voice.rules";

const TRANSCRIBE_MUTATION = graphql(`
  mutation Transcribe($mediaKey: String!) {
    transcribe(mediaKey: $mediaKey) { text language durationSeconds }
  }
`);
const VOICES_QUERY = graphql(`
  query Voices($language: String) {
    voices(language: $language) { id language locale quality }
  }
`);

const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0]);

// Fake Whisper and Piper servers: one fixed answer, every call recorded.
function servers(options: { down?: boolean } = {}) {
  const heard: number[] = [];
  const spoken: { text: string; voice: string }[] = [];
  const ports: VoicePorts = {
    gate: new TranscribeGate(2),
    transcriber: {
      transcribe: async ({ bytes }) => {
        if (options.down) throw new VoiceUnavailable("down");
        heard.push(bytes.byteLength);
        return { text: "bonjour", language: "fr", durationSeconds: 2.5 };
      },
    },
    speaker: {
      voices: async () => {
        if (options.down) throw new VoiceUnavailable("down");
        return [
          { id: "fr_FR-a", language: "fr", locale: "fr_FR", quality: "medium" },
          { id: "en_US-a", language: "en", locale: "en_US", quality: null },
        ];
      },
      speak: async (input) => {
        if (options.down) throw new VoiceUnavailable("down");
        spoken.push(input);
        return {
          stream: new Blob([new Uint8Array([1, 2, 3])]).stream(),
          type: "audio/wav",
        };
      },
    },
  };
  return { ports, heard, spoken };
}

type Kit = ReturnType<typeof authApp>;

const upload = (kit: Kit, token: string, body: Uint8Array = webm) =>
  kit.app.fetch(
    new Request("https://ui.ruxia.test/media/voice-clips", {
      method: "PUT",
      headers: {
        "content-type": "audio/webm",
        "content-length": String(body.byteLength),
        authorization: `Bearer ${token}`,
      },
      body: body as BodyInit,
    }),
  );

const speech = (
  kit: Kit,
  id: string,
  token: string | null,
  client = true,
  server?: unknown,
) =>
  kit.app.fetch(
    new Request(`https://api.ruxia.test/speech/${id}`, {
      headers: {
        ...(client && { "x-ruxia-client": "spec" }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
    }),
    server as never,
  );

// A stand-in for Bun's server: records the idle time each request asks for.
function timeouts() {
  const asked: number[] = [];
  return {
    asked,
    server: {
      timeout: (_: Request, seconds: number) => asked.push(seconds),
      requestIP: () => ({ address: "203.0.113.7", family: "IPv4", port: 1 }),
    },
  };
}

describe("transcribe over /graphql", () => {
  test("a member uploads a clip, transcribes it, and the clip is gone", async () => {
    const { ports, heard } = servers();
    const { bucket, objects } = memoryBucket();
    const kit = authApp(undefined, { voice: ports, media: bucket });
    const ada = await signedInAccount(kit);
    const sent = await upload(kit, ada.token);
    expect(sent.status).toBe(200);
    const { key } = (await sent.json()) as { key: string };
    expect([...objects.keys()]).toEqual([`voice-clips/${key}`]);
    const out = await kit
      .client(ada.token)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: key } });
    expect(out.data?.transcribe).toEqual({
      text: "bonjour",
      language: "fr",
      durationSeconds: 2.5,
    });
    expect(heard).toEqual([webm.byteLength]);
    expect(objects.size).toBe(0);
    expect(await appMongo.db.voiceClips.count({ key })).toBe(0);
    const again = await kit
      .client(ada.token)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: key } });
    expect(codeOf(again)).toBe("voice.errors.clip-not-found");
  });

  test("a member holding a full set of stale clips can upload again", async () => {
    const { bucket } = memoryBucket();
    const kit = authApp(undefined, { voice: servers().ports, media: bucket });
    const ada = await signedInAccount(kit);
    const first = await upload(kit, ada.token);
    expect(first.status).toBe(200);
    const owner = (
      await appMongo.db.voiceClips.raw.findOne({}, { sort: { _id: -1 } })
    )?.ownerId as string;
    await appMongo.db.voiceClips.raw.deleteMany({ ownerId: owner });
    const old = new Date(Date.now() - 2 * CLIP_TTL_MS);
    for (let i = 0; i < MAX_CLIPS; i += 1) {
      await appMongo.as(owner).db.voiceClips.create({
        ownerId: owner,
        key: crypto.randomUUID(),
        mime: "audio/webm",
        bytes: 1,
      });
    }
    await appMongo.db.voiceClips.raw.updateMany(
      { ownerId: owner },
      { $set: { createdAt: old } },
    );
    expect(await appMongo.db.voiceClips.count({ ownerId: owner })).toBe(
      MAX_CLIPS,
    );
    const again = await upload(kit, ada.token);
    expect(again.status).toBe(200);
    expect(await appMongo.db.voiceClips.count({ ownerId: owner })).toBe(1);
  });

  test("another member and the admin never read a clip", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const ada = await signedInAccount(kit);
    const bob = await signedInAccount(kit, { name: "Bob" });
    const root = await signedInAccount(kit, { role: "admin", name: "Root" });
    const { key } = (await (await upload(kit, ada.token)).json()) as {
      key: string;
    };
    for (const other of [bob, root]) {
      const out = await kit
        .client(other.token)
        .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: key } });
      expect(codeOf(out)).toBe("voice.errors.clip-not-found");
    }
  });

  test("anonymous and role-less callers are refused first", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const anon = await kit
      .client(null)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: "k" } });
    expect(codeOf(anon)).toBe("auth.errors.unauthenticated");
    const none = await signedInAccount(kit, { role: null, name: "Nora" });
    const out = await kit
      .client(none.token)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: "k" } });
    expect(codeOf(out)).toBe("auth.errors.forbidden");
  });

  test("without WHISPER_URL the answer is 503 unavailable and the clip stays", async () => {
    const { bucket, objects } = memoryBucket();
    const kit = authApp(undefined, { media: bucket });
    const ada = await signedInAccount(kit);
    const { key } = (await (await upload(kit, ada.token)).json()) as {
      key: string;
    };
    const out = await kit
      .client(ada.token)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: key } });
    expect(codeOf(out)).toBe("voice.errors.unavailable");
    expect(objects.size).toBe(1);
  });

  test("a member past the limit gets 429 before the clip is read", async () => {
    const { ports, heard } = servers();
    const kit = authApp(countingThrottle({ after: 0 }), { voice: ports });
    const ada = await signedInAccount(kit);
    const out = await kit
      .client(ada.token)
      .query(TRANSCRIBE_MUTATION, { variables: { mediaKey: "k" } });
    expect(codeOf(out)).toBe("voice.errors.too-many-transcriptions");
    expect(heard).toEqual([]);
  });
});

describe("idle time for the slow requests", () => {
  test("transcribe asks for 150 s on its own request", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const ada = await signedInAccount(kit);
    const { asked, server } = timeouts();
    const res = await kit.app.fetch(
      new Request("https://api.ruxia.test/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ruxia-client": "spec",
          authorization: `Bearer ${ada.token}`,
        },
        body: JSON.stringify({
          query: "mutation($k: String!) { transcribe(mediaKey: $k) { text } }",
          variables: { k: crypto.randomUUID() },
        }),
      }),
      server as never,
    );
    // The key names no clip (404): the timeout was asked before the service.
    expect(res.status).toBe(404);
    expect(asked).toEqual([SLOW_SECONDS]);
    expect(SLOW_SECONDS).toBe(150);
  });

  test("a query does not ask for more time", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const ada = await signedInAccount(kit);
    const { asked, server } = timeouts();
    await kit.app.fetch(
      new Request("https://api.ruxia.test/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ruxia-client": "spec",
          authorization: `Bearer ${ada.token}`,
        },
        body: JSON.stringify({ query: "{ voices { id } }" }),
      }),
      server as never,
    );
    expect(asked).toEqual([]);
  });
});

describe("voices over /graphql", () => {
  test("lists the voices, or those of one language", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const ada = await signedInAccount(kit);
    const all = await kit.client(ada.token).query(VOICES_QUERY);
    expect(all.data?.voices.map((v) => v.id)).toEqual(["en_US-a", "fr_FR-a"]);
    const fr = await kit
      .client(ada.token)
      .query(VOICES_QUERY, { variables: { language: "fr-CA" } });
    expect(fr.data?.voices).toEqual([
      { id: "fr_FR-a", language: "fr", locale: "fr_FR", quality: "medium" },
    ]);
  });

  test("without PIPER_URL it is unavailable, not a crash", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const out = await kit.client(ada.token).query(VOICES_QUERY);
    expect(codeOf(out)).toBe("voice.errors.unavailable");
  });
});

describe("GET /speech/:messageId", () => {
  async function answered(kit: Kit) {
    const ada = await memberOf(kit, { adapters: scripted("Bonjour le monde") });
    const id = await startedBy(ada);
    await ask(kit, ada, id, "salut");
    const message = await appMongo.db.messages.raw.findOne({
      conversationId: new (await import("mongodb")).ObjectId(id),
      role: "assistant",
    });
    return { ada, id, messageId: String(message?._id) };
  }

  test("streams the audio of the member's own message with the persona's voice", async () => {
    const { ports, spoken } = servers();
    const kit = authApp(undefined, { voice: ports });
    const { ada, messageId } = await answered(kit);
    const res = await speech(kit, messageId, ada.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(spoken).toEqual([{ text: "Bonjour le monde", voice: "fr_FR-a" }]);
  });

  test("asks for 150 s of idle time for its own request", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const { ada, messageId } = await answered(kit);
    const { asked, server } = timeouts();
    const res = await speech(kit, messageId, ada.token, true, server);
    expect(res.status).toBe(200);
    expect(asked).toEqual([SLOW_SECONDS]);
  });

  test("needs the client header, a session and a role", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const { ada, messageId } = await answered(kit);
    expect((await speech(kit, messageId, ada.token, false)).status).toBe(403);
    expect((await speech(kit, messageId, null)).status).toBe(401);
    const none = await signedInAccount(kit, { role: null, name: "Nora" });
    expect((await speech(kit, messageId, none.token)).status).toBe(403);
  });

  test("another member and the admin get message-not-found", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const { messageId } = await answered(kit);
    const bob = await signedInAccount(kit, { name: "Bob" });
    const root = await signedInAccount(kit, { role: "admin", name: "Root" });
    for (const other of [bob, root]) {
      const res = await speech(kit, messageId, other.token);
      expect(res.status).toBe(404);
      expect(JSON.stringify(await res.json())).toContain(
        "conversations.errors.message-not-found",
      );
    }
  });

  test("a message of a deleted conversation is message-not-found", async () => {
    const kit = authApp(undefined, { voice: servers().ports });
    const { ada, id, messageId } = await answered(kit);
    const { ObjectId } = await import("mongodb");
    await appMongo.db.conversations.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { deletedAt: new Date() } },
    );
    const res = await speech(kit, messageId, ada.token);
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).toContain(
      "conversations.errors.message-not-found",
    );
  });

  test("without PIPER_URL it answers 503 unavailable", async () => {
    const kit = authApp();
    const { ada, messageId } = await answered(kit);
    const res = await speech(kit, messageId, ada.token);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toContain(
      "voice.errors.unavailable",
    );
  });

  test("a throttled member gets 429", async () => {
    const kit = authApp(countingThrottle({ after: 0 }), {
      voice: servers().ports,
    });
    const ada = await signedInAccount(kit);
    const res = await speech(kit, "0".repeat(24), ada.token);
    expect(res.status).toBe(429);
  });
});
