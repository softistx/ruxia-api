import { describe, expect, test } from "bun:test";
import type { Viewer } from "../../auth/viewer";
import { Throttled } from "../../limits/ports";
import { type Transcript, VoiceUnavailable } from "./voice.integrity";
import type { Voice } from "./voice.rules";
import { VoiceService } from "./voice.service";

const viewer = { id: "u1" } as Viewer;
const refused = (code: string) => ({ extensions: { code } });

function kit(
  options: {
    clip?: { bytes: Uint8Array; type: string };
    heard?: Transcript | Error;
    voices?: Voice[] | Error;
    throttled?: boolean;
  } = {},
) {
  const log = { forgotten: [] as string[], sent: [] as string[], limited: 0 };
  const service = new VoiceService(
    {
      clips: {
        read: async () => ("clip" in options ? options.clip : undefined),
        forget: async (_owner, key) => {
          log.forgotten.push(key);
        },
      },
      transcriber: {
        transcribe: async () => {
          log.sent.push("sent");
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
    },
    viewer,
  );
  return { service, log };
}

const clip = { bytes: new Uint8Array([1]), type: "audio/webm" };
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
      { throttle: { transcriptions: () => async () => {} } } as never,
      null,
    );
    await expect(service.transcribe("k")).rejects.toThrow("needs a viewer");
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
