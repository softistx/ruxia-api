import { describe, expect, test } from "bun:test";
import {
  MAX_AUDIO_BYTES,
  piperSpeaker,
  VOICES_DOWN_MS,
  VOICES_TTL_MS,
  voicesOf,
  whisperTranscriber,
} from "./voice.clients";
import { VoiceTimeout, VoiceUnavailable } from "./voice.integrity";

const signal = () => new AbortController().signal;

type Call = { url: string; init: RequestInit | undefined };
function fake(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return answer(call);
  };
  return { calls, fetch };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("whisperTranscriber", () => {
  const audio = { bytes: new Uint8Array([1, 2, 3]), type: "audio/webm" };

  test("posts the clip as multipart and reads the answer", async () => {
    const f = fake(() =>
      json({ text: " bonjour ", language: "French", duration: 3.5 }),
    );
    const t = whisperTranscriber({
      baseUrl: "http://whisper:8000/",
      model: "m",
      fetch: f.fetch,
    });
    const heard = await t.transcribe({ ...audio, language: "fr" }, signal());
    expect(heard).toEqual({
      text: "bonjour",
      language: "french",
      durationSeconds: 3.5,
    });
    const call = f.calls[0];
    expect(call?.url).toBe("http://whisper:8000/v1/audio/transcriptions");
    expect(call?.init?.redirect).toBe("error");
    const form = call?.init?.body as FormData;
    expect(form.get("model")).toBe("m");
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("language")).toBe("fr");
    expect((form.get("file") as File).size).toBe(3);
  });

  test("a language the server omits is null", async () => {
    const f = fake(() => json({ text: "x", duration: 1 }));
    const t = whisperTranscriber({
      baseUrl: "http://w",
      model: "m",
      fetch: f.fetch,
    });
    expect((await t.transcribe(audio, signal())).language).toBeNull();
  });

  test("a failure, a bad status and a bad answer are VoiceUnavailable", async () => {
    const make = (answer: () => Response | Promise<Response>) =>
      whisperTranscriber({
        baseUrl: "http://w",
        model: "m",
        fetch: fake(answer).fetch,
      });
    for (const answer of [
      () => Promise.reject(new Error("secret host")),
      () => json({ error: "x" }, 500),
      () => new Response("not json"),
      () => json({ text: "x" }),
      () => json(["x"]),
    ]) {
      const error = await make(answer)
        .transcribe(audio, signal())
        .catch((e) => e);
      expect(error).toBeInstanceOf(VoiceUnavailable);
      expect(error.message).not.toContain("secret");
    }
  });
});

describe("voicesOf", () => {
  test("reads the voices of Piper's list, leaving out the malformed", () => {
    expect(
      voicesOf({
        "fr_FR-siwis-medium": {
          language: { code: "fr_FR", family: "fr" },
          quality: "medium",
        },
        "en_US-amy": { language: { code: "en_US" } },
        bad: { language: "fr" },
        worse: null,
      }),
    ).toEqual([
      {
        id: "fr_FR-siwis-medium",
        language: "fr",
        locale: "fr_FR",
        quality: "medium",
      },
      { id: "en_US-amy", language: "en", locale: "en_US", quality: null },
    ]);
    expect(voicesOf("nope")).toEqual([]);
    expect(voicesOf([])).toEqual([]);
  });
});

describe("piperSpeaker", () => {
  const list = {
    "fr_FR-a": { language: { code: "fr_FR", family: "fr" } },
  };

  test("remembers the voices for five minutes", async () => {
    let at = 1_000;
    const f = fake(() => json(list));
    const s = piperSpeaker({
      baseUrl: "http://piper:5000",
      fetch: f.fetch,
      now: () => at,
    });
    expect(await s.voices(signal())).toHaveLength(1);
    expect(await s.voices(signal())).toHaveLength(1);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.url).toBe("http://piper:5000/voices");
    at += VOICES_TTL_MS;
    await s.voices(signal());
    expect(f.calls).toHaveLength(2);
  });

  test("a server that is down is not asked again for 30 seconds", async () => {
    let at = 1_000;
    let up = false;
    const f = fake(() => (up ? json(list) : json({}, 503)));
    const s = piperSpeaker({
      baseUrl: "http://piper:5000",
      fetch: f.fetch,
      now: () => at,
    });
    await expect(s.voices(signal())).rejects.toBeInstanceOf(VoiceUnavailable);
    await expect(s.voices(signal())).rejects.toBeInstanceOf(VoiceUnavailable);
    expect(f.calls).toHaveLength(1);
    up = true;
    at += VOICES_DOWN_MS;
    expect(await s.voices(signal())).toHaveLength(1);
    expect(f.calls).toHaveLength(2);
  });

  test("a caller who left does not mark the server down", async () => {
    const f = fake(() => Promise.reject(new Error("aborted")));
    const s = piperSpeaker({
      baseUrl: "http://piper:5000",
      fetch: f.fetch,
      now: () => 1_000,
    });
    await expect(s.voices(AbortSignal.abort())).rejects.toBeInstanceOf(
      VoiceUnavailable,
    );
    await expect(s.voices(signal())).rejects.toBeInstanceOf(VoiceUnavailable);
    expect(f.calls).toHaveLength(2);
  });

  test("streams the audio of a text", async () => {
    const f = fake(
      () =>
        new Response(new Uint8Array([9, 9]), {
          headers: { "content-type": "audio/wav; charset=x" },
        }),
    );
    const s = piperSpeaker({ baseUrl: "http://piper:5000", fetch: f.fetch });
    const out = await s.speak({ text: "salut", voice: "fr_FR-a" }, signal());
    expect(out.type).toBe("audio/wav");
    expect(await new Response(out.stream).arrayBuffer()).toHaveProperty(
      "byteLength",
      2,
    );
    expect(f.calls[0]?.url).toBe("http://piper:5000/");
    expect(JSON.parse(f.calls[0]?.init?.body as string)).toEqual({
      text: "salut",
      voice: "fr_FR-a",
    });
  });

  test("an answer that is not audio, or a failure, is VoiceUnavailable", async () => {
    for (const answer of [
      () => json({ ok: true }),
      () => json({}, 502),
      () => Promise.reject(new Error("down")),
    ]) {
      const s = piperSpeaker({
        baseUrl: "http://p",
        fetch: fake(answer).fetch,
      });
      expect(
        s.speak({ text: "x", voice: "v" }, signal()),
      ).rejects.toBeInstanceOf(VoiceUnavailable);
    }
  });

  test("the header deadline does not cut a body that streams after it", async () => {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await Bun.sleep(60);
        controller.enqueue(new Uint8Array([7]));
        controller.close();
      },
    });
    const f = fake(
      () => new Response(body, { headers: { "content-type": "audio/wav" } }),
    );
    const s = piperSpeaker({ baseUrl: "http://p", fetch: f.fetch });
    const out = await s.speak({ text: "x", voice: "v" }, signal());
    expect([
      ...new Uint8Array(await new Response(out.stream).arrayBuffer()),
    ]).toEqual([7]);
  });

  test("an empty voice list is not remembered", async () => {
    const f = fake(() => json({}));
    const s = piperSpeaker({ baseUrl: "http://p", fetch: f.fetch });
    await s.voices(signal());
    await s.voices(signal());
    expect(f.calls).toHaveLength(2);
  });

  test("cuts an audio stream past the cap", async () => {
    const chunk = new Uint8Array(MAX_AUDIO_BYTES / 2 + 1);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    const f = fake(
      () => new Response(body, { headers: { "content-type": "audio/wav" } }),
    );
    const s = piperSpeaker({ baseUrl: "http://p", fetch: f.fetch });
    const out = await s.speak({ text: "x", voice: "v" }, signal());
    expect(new Response(out.stream).arrayBuffer()).rejects.toBeInstanceOf(
      VoiceUnavailable,
    );
  });
});

describe("a Whisper that does not answer in time", () => {
  test("is a VoiceTimeout, a caller who left is not", async () => {
    const slow = (_: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) reject(new Error("x"));
        init?.signal?.addEventListener("abort", () => reject(new Error("x")));
      });
    const t = whisperTranscriber({
      baseUrl: "http://w",
      model: "m",
      fetch: slow,
      transcribeMs: 10,
    });
    const audio = { bytes: new Uint8Array([1]), type: "audio/webm" };
    await expect(t.transcribe(audio, signal())).rejects.toBeInstanceOf(
      VoiceTimeout,
    );
    const left = AbortSignal.abort();
    const caught = await t.transcribe(audio, left).catch((e) => e);
    expect(caught).toBeInstanceOf(VoiceUnavailable);
    expect(caught).not.toBeInstanceOf(VoiceTimeout);
  });
});
