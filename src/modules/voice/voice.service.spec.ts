import { describe, expect, test } from "bun:test";
import type { Viewer } from "../../auth/viewer";
import { Throttled } from "../../limits/ports";
import { TranscribeGate } from "./voice.gate";
import {
  type Transcript,
  VoiceTimeout,
  VoiceUnavailable,
} from "./voice.integrity";
import { CLIP_UNTIMED_MAX_BYTES, type Voice } from "./voice.rules";
import { VoiceService } from "./voice.service";

const viewer = { id: "u1" } as Viewer;
const refused = (code: string) => ({ extensions: { code } });

function kit(
  options: {
    clip?: { bytes: Uint8Array; type: string };
    heard?: Transcript | Error;
    voices?: Voice[] | Error;
    throttled?: boolean;
    gate?: TranscribeGate;
    signal?: AbortSignal;
    onTranscribe?: () => Promise<void> | void;
  } = {},
) {
  const log = {
    forgotten: [] as string[],
    released: [] as string[],
    sent: [] as string[],
    limited: 0,
  };
  const service = new VoiceService(
    {
      clips: {
        read: async () => ("clip" in options ? options.clip : undefined),
        forget: async (_owner, key) => {
          log.forgotten.push(key);
        },
        release: async (_owner, key) => {
          log.released.push(key);
        },
      },
      transcriber: {
        transcribe: async () => {
          log.sent.push("sent");
          await options.onTranscribe?.();
          const heard = options.heard ?? {
            text: "hi",
            language: "en",
            durationSeconds: 2,
          };
          if (heard instanceof Error) throw heard;
          return heard;
        },
      },
      speaker: {
        voices: async () => {
          const voices = options.voices ?? [];
          if (voices instanceof Error) throw voices;
          return voices;
        },
      },
      throttle: {
        transcriptions: () => async () => {
          log.limited += 1;
          if (options.throttled) throw new Throttled("transcriptions", 61);
        },
      },
      gate: options.gate ?? new TranscribeGate(2),
    },
    viewer,
    options.signal ?? new AbortController().signal,
  );
  return { service, log };
}

const clip = {
  bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]),
  type: "audio/webm",
};
const voice = (id: string, language: string): Voice => ({
  id,
  language,
  locale: language,
  quality: null,
});

describe("VoiceService.transcribe", () => {
  test("transcribes the clip and removes it", async () => {
    const { service, log } = kit({ clip });
    expect(await service.transcribe("k1")).toEqual({
      text: "hi",
      language: "en",
      durationSeconds: 2,
    });
    expect(log.forgotten).toEqual(["k1"]);
  });

  test("counts the call first: a throttled member gets 429, nothing is read", async () => {
    const { service, log } = kit({ clip, throttled: true });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.too-many-transcriptions"),
    );
    expect(log.sent).toEqual([]);
  });

  test("an unknown or foreign clip is not-found", async () => {
    const { service } = kit();
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.clip-not-found"),
    );
  });

  test("an unavailable server is 503 and the clip is kept", async () => {
    const { service, log } = kit({ clip, heard: new VoiceUnavailable("down") });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.unavailable"),
    );
    expect(log.forgotten).toEqual([]);
    expect(log.released).toEqual(["k1"]);
  });

  test("a clip transcribed is forgotten, not given back", async () => {
    const { service, log } = kit({ clip });
    await service.transcribe("k1");
    expect(log.forgotten).toEqual(["k1"]);
    expect(log.released).toEqual([]);
  });

  test("audio over five minutes is refused and the clip removed", async () => {
    const { service, log } = kit({
      clip,
      heard: { text: "long", language: null, durationSeconds: 301 },
    });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.clip-too-long"),
    );
    expect(log.forgotten).toEqual(["k1"]);
  });

  test("any other failure is not worded as unavailable", async () => {
    const boom = new Error("boom");
    const { service } = kit({ clip, heard: boom });
    await expect(service.transcribe("k1")).rejects.toBe(boom);
  });

  test("an operation needs a viewer", async () => {
    const service = new VoiceService(
      {} as never,
      null,
      new AbortController().signal,
    );
    await expect(service.transcribe("k")).rejects.toThrow("needs a viewer");
  });

  test("audio that is not what it declares is not-found and removed", async () => {
    const { service, log } = kit({
      clip: { bytes: new Uint8Array([1, 2, 3, 4]), type: "audio/webm" },
    });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.clip-not-found"),
    );
    expect(log.forgotten).toEqual(["k1"]);
    expect(log.sent).toEqual([]);
  });

  test("a clip with no length that weighs over five minutes is refused before Whisper", async () => {
    const { service, log } = kit({
      clip: {
        bytes: new Uint8Array(CLIP_UNTIMED_MAX_BYTES + 1)
          .fill(0, 0)
          .map((_, i) =>
            i === 0
              ? 0x1a
              : i === 1
                ? 0x45
                : i === 2
                  ? 0xdf
                  : i === 3
                    ? 0xa3
                    : 0,
          ),
        type: "audio/webm",
      },
    });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.clip-too-long"),
    );
    expect(log.forgotten).toEqual(["k1"]);
    expect(log.sent).toEqual([]);
  });

  test("a deadline timeout is too long and removes the clip", async () => {
    const { service, log } = kit({ clip, heard: new VoiceTimeout() });
    await expect(service.transcribe("k1")).rejects.toMatchObject(
      refused("voice.errors.clip-too-long"),
    );
    expect(log.forgotten).toEqual(["k1"]);
  });

  test("a second transcription at once is refused, and the place is given back", async () => {
    const gate = new TranscribeGate(2);
    let release: () => void = () => {};
    const first = kit({
      clip,
      gate,
      onTranscribe: () => new Promise<void>((resolve) => (release = resolve)),
    });
    const running = first.service.transcribe("k1");
    await Bun.sleep(5);
    const second = kit({ clip, gate });
    await expect(second.service.transcribe("k2")).rejects.toMatchObject(
      refused("voice.errors.too-many-transcriptions"),
    );
    release();
    await running;
    expect((await second.service.transcribe("k2")).text).toBe("hi");
  });

  test("a failure gives the place back too", async () => {
    const gate = new TranscribeGate(1);
    const failing = kit({ clip, gate, heard: new VoiceUnavailable("down") });
    await expect(failing.service.transcribe("k1")).rejects.toBeDefined();
    expect(gate.enter("u1")).toBeDefined();
  });

  test("a member who leaves still holds the place until Whisper answers", async () => {
    const leaving = new AbortController();
    const gate = new TranscribeGate(2);
    let finish: () => void = () => undefined;
    const working = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { service, log } = kit({
      clip,
      gate,
      signal: leaving.signal,
      onTranscribe: () => working,
    });
    const pending = service.transcribe("k1");
    await Promise.resolve();
    leaving.abort();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(gate.enter("u1")).toBeUndefined();
    finish();
    await pending;
    expect(log.forgotten).toEqual([]);
    expect(gate.enter("u1")).toBeDefined();
  });

  test("a member who leaves keeps the clip", async () => {
    const leaving = new AbortController();
    const { service, log } = kit({
      clip,
      signal: leaving.signal,
      onTranscribe: () => leaving.abort(),
    });
    await service.transcribe("k1");
    expect(log.forgotten).toEqual([]);
    expect(log.released).toEqual(["k1"]);
  });
});

describe("VoiceService.voices", () => {
  const voices = [
    voice("fr-b", "fr"),
    voice("en-a", "en"),
    voice("fr-a", "fr"),
  ];

  test("lists every voice by id, or those of one language", async () => {
    const { service } = kit({ voices });
    expect((await service.voices(null)).map((v) => v.id)).toEqual([
      "en-a",
      "fr-a",
      "fr-b",
    ]);
    expect((await service.voices("fr_CA")).map((v) => v.id)).toEqual([
      "fr-a",
      "fr-b",
    ]);
  });

  test("an unavailable server is 503", async () => {
    const { service } = kit({ voices: new VoiceUnavailable("down") });
    await expect(service.voices(undefined)).rejects.toMatchObject(
      refused("voice.errors.unavailable"),
    );
  });
});

describe("VoiceService.transcribeAudio", () => {
  test("hears the clip it is given and returns the words", async () => {
    const { service, log } = kit();
    expect(await service.transcribeAudio(clip)).toEqual({
      text: "hi",
      language: "en",
      durationSeconds: 2,
    });
    expect(log.sent).toEqual(["sent"]);
  });

  test("counts the call first: a throttled member gets 429", async () => {
    const { service, log } = kit({ throttled: true });
    await expect(service.transcribeAudio(clip)).rejects.toMatchObject(
      refused("voice.errors.too-many-transcriptions"),
    );
    expect(log.sent).toEqual([]);
  });

  test("a recording with no words is 422 no-speech", async () => {
    const { service } = kit({
      heard: { text: "  ", language: "en", durationSeconds: 2 },
    });
    await expect(service.transcribeAudio(clip)).rejects.toMatchObject(
      refused("voice.errors.no-speech"),
    );
  });

  test("a clip longer than five minutes is 413 clip-too-long", async () => {
    const { service } = kit({
      heard: { text: "long", language: "en", durationSeconds: 301 },
    });
    await expect(service.transcribeAudio(clip)).rejects.toMatchObject(
      refused("voice.errors.clip-too-long"),
    );
  });

  test("an unavailable server is 503", async () => {
    const { service } = kit({ heard: new VoiceUnavailable("down") });
    await expect(service.transcribeAudio(clip)).rejects.toMatchObject(
      refused("voice.errors.unavailable"),
    );
  });

  test("bytes that are not the declared audio are refused", async () => {
    const { service, log } = kit();
    await expect(
      service.transcribeAudio({
        bytes: new Uint8Array([1, 2, 3]),
        type: "audio/webm",
      }),
    ).rejects.toMatchObject(refused("voice.errors.clip-not-found"));
    expect(log.sent).toEqual([]);
  });
});
