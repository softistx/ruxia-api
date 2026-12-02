import { CLIP_MAX_SECONDS, CLIP_UNTIMED_MAX_BYTES } from "./voice.rules";

// What a clip is read as before the Whisper server is given it: its container
// is sniffed (the declared type must be the one its first bytes show) and its
// length read from the container's header, so a clip over five minutes never
// reaches the CPU. A container that does not say how long it lasts (a
// browser's WebM, an MP3) is held to a byte cap instead.
type Format = "wav" | "ogg" | "webm" | "mp3" | "mp4";

const formats: Record<string, Format> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "mp4",
};

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// The container the first bytes show, undefined for anything else.
function sniff(bytes: Uint8Array): Format | undefined {
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE")
    return "wav";
  if (ascii(bytes, 0, 4) === "OggS") return "ogg";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf) {
    return bytes[3] === 0xa3 ? "webm" : undefined;
  }
  if (ascii(bytes, 4, 4) === "ftyp") return "mp4";
  if (ascii(bytes, 0, 3) === "ID3") return "mp3";
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return "mp3";
  return undefined;
}

// WAV: the data chunk's size over the bytes a second the format chunk's sample
// rate, channels and bits give (its own `byteRate` field can be forged).
function wavSeconds(bytes: Uint8Array) {
  const view = viewOf(bytes);
  let byteRate = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    if (id === "fmt " && at + 24 <= bytes.length) {
      byteRate =
        (view.getUint32(at + 12, true) *
          view.getUint16(at + 10, true) *
          view.getUint16(at + 22, true)) /
        8;
    } else if (id === "data") {
      const data = Math.min(size, bytes.length - at - 8);
      return byteRate > 0 ? data / byteRate : undefined;
    }
    at += 8 + size + (size % 2);
  }
  return undefined;
}

// The tail of an Ogg file searched for its last page (a page is 64 KiB at most).
const OGG_TAIL_BYTES = 65_536;

// Ogg: the last page's granule position over the sample rate the first page's
// codec header gives (Opus always counts 48 kHz).
function oggSeconds(bytes: Uint8Array) {
  const view = viewOf(bytes);
  let rate: number | undefined;
  let skip = 0;
  if (ascii(bytes, 28, 8) === "OpusHead") {
    rate = 48_000;
    skip = view.getUint16(38, true);
  } else if (ascii(bytes, 29, 6) === "vorbis") {
    rate = view.getUint32(40, true);
  }
  if (rate === undefined || rate === 0) return undefined;
  const floor = Math.max(0, bytes.length - OGG_TAIL_BYTES);
  for (let at = bytes.length - 14; at >= floor; at -= 1) {
    if (
      bytes[at] !== 0x4f ||
      bytes[at + 1] !== 0x67 ||
      bytes[at + 2] !== 0x67 ||
      bytes[at + 3] !== 0x53
    ) {
      continue;
    }
    const granule = view.getBigUint64(at + 6, true);
    if (granule === 0xffff_ffff_ffff_ffffn) return undefined;
    return (Number(granule) - skip) / rate;
  }
  return undefined;
}

// MP4: the movie header's duration over its timescale.
function mp4Seconds(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const find = (from: number, to: number, wanted: string): number => {
    for (let at = from; at + 8 <= to; ) {
      const size = view.getUint32(at, false);
      if (ascii(bytes, at + 4, 4) === wanted) return at + 8;
      if (size < 8) return -1;
      at += size;
    }
    return -1;
  };
  const moov = find(0, bytes.length, "moov");
  if (moov < 0) return undefined;
  const mvhd = find(moov, bytes.length, "mvhd");
  if (mvhd < 0 || mvhd + 28 > bytes.length) return undefined;
  const long = bytes[mvhd] === 1;
  const scale = view.getUint32(mvhd + (long ? 20 : 12), false);
  const duration = long
    ? Number(view.getBigUint64(mvhd + 24, false))
    : view.getUint32(mvhd + 16, false);
  return scale > 0 && duration > 0 ? duration / scale : undefined;
}

// WebM: the Duration element of the segment's info, before the first cluster
// (a live recording has none).
function webmSeconds(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const end = Math.min(bytes.length - 10, 4096);
  let scale = 1_000_000;
  for (let at = 0; at < end; at += 1) {
    if (
      bytes[at] === 0x1f &&
      bytes[at + 1] === 0x43 &&
      bytes[at + 2] === 0xb6
    ) {
      break;
    }
    if (
      bytes[at] === 0x2a &&
      bytes[at + 1] === 0xd7 &&
      bytes[at + 2] === 0xb1
    ) {
      const length = (bytes[at + 3] ?? 0) & 0x0f;
      scale = 0;
      for (let i = 0; i < length; i += 1) {
        scale = scale * 256 + (bytes[at + 4 + i] ?? 0);
      }
    }
    if (bytes[at] === 0x44 && bytes[at + 1] === 0x89) {
      const size = bytes[at + 2];
      const duration =
        size === 0x84
          ? view.getFloat32(at + 3, false)
          : size === 0x88
            ? view.getFloat64(at + 3, false)
            : undefined;
      return duration === undefined ? undefined : (duration * scale) / 1e9;
    }
  }
  return undefined;
}

const seconds: Record<Format, (bytes: Uint8Array) => number | undefined> = {
  wav: wavSeconds,
  ogg: oggSeconds,
  mp4: mp4Seconds,
  webm: webmSeconds,
  mp3: () => undefined,
};

export type ClipCheck =
  | { ok: true; seconds: number | undefined }
  | { ok: false; reason: "type" | "long" };

// Whether a clip of declared type `type` may be transcribed: `type` when its
// bytes are not what it declares (or an unknown container), `long` when it
// lasts more than five minutes by its header or weighs more than five minutes
// of speech can (the header is the uploader's word, the size is not).
export function inspectClip(bytes: Uint8Array, type: string): ClipCheck {
  const format = sniff(bytes);
  if (format === undefined || formats[type] !== format) {
    return { ok: false, reason: "type" };
  }
  let heard: number | undefined;
  try {
    heard = seconds[format](bytes);
  } catch {
    heard = undefined;
  }
  // The size bound holds whatever the header says, which the uploader writes.
  if (bytes.byteLength > CLIP_UNTIMED_MAX_BYTES) {
    return { ok: false, reason: "long" };
  }
  if (heard !== undefined && Number.isFinite(heard) && heard > 0) {
    return heard > CLIP_MAX_SECONDS
      ? { ok: false, reason: "long" }
      : { ok: true, seconds: heard };
  }
  return { ok: true, seconds: undefined };
}
