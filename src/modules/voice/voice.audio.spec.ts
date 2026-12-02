import { describe, expect, test } from "bun:test";
import { inspectClip } from "./voice.audio";
import { CLIP_UNTIMED_MAX_BYTES } from "./voice.rules";

const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
const u32 = (value: number, little = true) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, little);
  return [...out];
};

// A WAV header with `seconds` of 16 kHz mono 16-bit audio declared (no payload).
function wav(seconds: number) {
  const rate = 32_000;
  const bytes = [
    ...text("RIFF"),
    ...u32(36),
    ...text("WAVE"),
    ...text("fmt "),
    ...u32(16),
    1,
    0,
    1,
    0,
    ...u32(16_000),
    ...u32(rate),
    2,
    0,
    16,
    0,
    ...text("data"),
    ...u32(seconds * rate),
  ];
  return Uint8Array.from(bytes);
}

describe("inspectClip", () => {
  test("a WAV whose header gives no length falls back to the byte cap", () => {
    expect(inspectClip(wav(0), "audio/wav")).toEqual({
      ok: true,
      seconds: undefined,
    });
  });

  test("a WAV that the header makes longer than five minutes is long", () => {
    // The payload is missing: the data size is bounded by what is there, so
    // build the real thing for a short one and trust the header for a long one.
    const short = new Uint8Array([...wav(2), ...new Uint8Array(64_000)]);
    expect(inspectClip(short, "audio/wav")).toEqual({ ok: true, seconds: 2 });
    const long = new Uint8Array([...wav(400), ...new Uint8Array(400 * 32_000)]);
    expect(inspectClip(long, "audio/x-wav")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("a WAV is timed by its sample rate, never by a forged byteRate", () => {
    // 8 kHz mono 8-bit (8,000 bytes a second), 6 MB of payload: 750 s, while
    // the byteRate field claims 1 MB a second (6 s).
    const u16 = (value: number) => [value & 0xff, value >> 8];
    const payload = 6_000_000;
    const forged = Uint8Array.from([
      ...text("RIFF"),
      ...u32(36 + payload),
      ...text("WAVE"),
      ...text("fmt "),
      ...u32(16),
      ...u16(1),
      ...u16(1),
      ...u32(8000),
      ...u32(1_000_000),
      ...u16(1),
      ...u16(8),
      ...text("data"),
      ...u32(payload),
      ...new Uint8Array(payload),
    ]);
    expect(inspectClip(forged, "audio/wav")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("a header that says a short length does not lift the byte cap", () => {
    const head = new Uint8Array(28 + 19);
    head.set(text("OggS"));
    new DataView(head.buffer).setBigUint64(6, 480_000n, true);
    head[26] = 1;
    head[27] = 19;
    head.set([...text("OpusHead"), 1, 1, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0], 28);
    const big = new Uint8Array(CLIP_UNTIMED_MAX_BYTES + 1);
    big.set(head);
    big.set(head, big.length - head.length);
    expect(inspectClip(big, "audio/ogg")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("an Ogg Opus is timed by its last granule position", () => {
    const page = (granule: bigint, body: number[]) => {
      const head = new Uint8Array(27 + 1 + body.length);
      head.set(text("OggS"));
      new DataView(head.buffer).setBigUint64(6, granule, true);
      head[26] = 1;
      head[27] = body.length;
      head.set(body, 28);
      return head;
    };
    const opusHead = [
      ...text("OpusHead"),
      1,
      1,
      0x38,
      0x01,
      0x80,
      0xbb,
      0,
      0,
      0,
      0,
      0,
    ];
    const make = (seconds: number) =>
      new Uint8Array([
        ...page(0n, opusHead),
        ...page(BigInt(seconds * 48_000 + 312), [1, 2, 3]),
      ]);
    expect(inspectClip(make(10), "audio/ogg")).toEqual({
      ok: true,
      seconds: 10,
    });
    expect(inspectClip(make(600), "audio/ogg")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("an MP4 is timed by its movie header", () => {
    const mvhd = (duration: number) => [
      ...u32(108, false),
      ...text("mvhd"),
      0,
      0,
      0,
      0,
      ...u32(0, false),
      ...u32(0, false),
      ...u32(1000, false),
      ...u32(duration, false),
      ...new Array(80).fill(0),
    ];
    const make = (ms: number) => {
      const inner = mvhd(ms);
      return Uint8Array.from([
        ...u32(20, false),
        ...text("ftyp"),
        ...text("isom"),
        0,
        0,
        0,
        0,
        ...text("isom"),
        ...u32(8 + inner.length, false),
        ...text("moov"),
        ...inner,
      ]);
    };
    expect(inspectClip(make(5000), "audio/mp4")).toEqual({
      ok: true,
      seconds: 5,
    });
    expect(inspectClip(make(900_000), "audio/mp4")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("a WebM is timed by its Duration when it has one", () => {
    const make = (seconds: number) => {
      const float = new Uint8Array(4);
      new DataView(float.buffer).setFloat32(0, seconds * 1000, false);
      return Uint8Array.from([
        0x1a,
        0x45,
        0xdf,
        0xa3,
        0,
        0,
        0,
        0,
        0x2a,
        0xd7,
        0xb1,
        0x83,
        0x0f,
        0x42,
        0x40,
        0x44,
        0x89,
        0x84,
        ...float,
        0,
        0,
        0,
        0,
      ]);
    };
    expect(inspectClip(make(30), "audio/webm")).toEqual({
      ok: true,
      seconds: 30,
    });
    expect(inspectClip(make(900), "audio/webm")).toEqual({
      ok: false,
      reason: "long",
    });
  });

  test("a clip with no length is held to a byte cap", () => {
    const webm = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
      return bytes;
    };
    expect(inspectClip(webm(1000), "audio/webm")).toEqual({
      ok: true,
      seconds: undefined,
    });
    expect(inspectClip(webm(CLIP_UNTIMED_MAX_BYTES + 1), "audio/webm")).toEqual(
      {
        ok: false,
        reason: "long",
      },
    );
  });

  test("bytes that are not what is declared, or not audio, are refused", () => {
    expect(inspectClip(wav(1), "audio/webm")).toEqual({
      ok: false,
      reason: "type",
    });
    expect(
      inspectClip(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "audio/mp4"),
    ).toEqual({
      ok: false,
      reason: "type",
    });
  });
});
