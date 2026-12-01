import { MiB } from "../../shared/sizes";

// What the module bounds (spec 4.13). A voice clip is what a member records and
// sends to be transcribed: it is read once and removed, never kept.
export const CLIP_MAX_BYTES = 10 * MiB;
// The longest speech Whisper is given (the server's own answer says how long
// the audio was; a longer one is refused after the call).
export const CLIP_MAX_SECONDS = 300;
// How many clips a member may hold unread, and how long one is kept before the
// next upload sweeps it.
export const MAX_CLIPS = 20;
export const CLIP_TTL_MS = 60 * 60 * 1000;
// The longest message read aloud, in characters.
export const SPEECH_MAX_CHARS = 5_000;

// The types a clip may have: what a browser's recorder and a phone produce.
export const clipTypes = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
] as const;

// An installed voice, as the voice server lists it.
export type Voice = {
  id: string;
  // The language family, lower case: `fr`, `en`.
  language: string;
  // The region code the voice was made for (`fr_FR`), as listed.
  locale: string;
  quality: string | null;
};

// The language family of a code a client or a locale gives: `fr`, `fr_FR`,
// `fr-CA` and `FR` all read `fr`.
export const familyOf = (code: string) =>
  code.trim().toLowerCase().split(/[-_]/)[0] ?? "";

// The voice a message is read with: the persona's own when it is installed,
// else the first installed voice of the member's language, else the first one.
// Undefined only when no voice is installed.
export function pickVoice(
  voices: readonly Voice[],
  wanted: string | null,
  language: string,
): Voice | undefined {
  const own = wanted === null ? undefined : voices.find((v) => v.id === wanted);
  if (own !== undefined) return own;
  const family = familyOf(language);
  return voices.find((v) => v.language === family) ?? voices[0];
}
