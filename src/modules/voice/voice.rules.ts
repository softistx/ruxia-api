import { MiB } from "../../shared/sizes";

// What the module bounds (spec 4.13). A voice clip is what a member records and
// sends to be transcribed: it is read once and removed, never kept.
export const CLIP_MAX_BYTES = 10 * MiB;
// The longest speech Whisper is given (the server's own answer says how long
// the audio was; a longer one is refused after the call).
export const CLIP_MAX_SECONDS = 300;
// The most bytes of a clip whose header does not say how long it lasts (a
// browser's WebM, an MP3): five minutes at 192 kbit/s, past which it is refused.
// A best-effort pre-filter: Opus speech is far lighter, so the Whisper deadline
// and the duration Whisper reports are the real bound.
export const CLIP_UNTIMED_MAX_BYTES = CLIP_MAX_SECONDS * 24_000;
// How many transcriptions run at once for the whole server, and the seconds a
// member who tried a second one at the same time is told to wait.
export const MAX_PARALLEL_TRANSCRIPTIONS = 2;
export const BUSY_RETRY_SECONDS = 10;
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

// Idle seconds a request that waits on a model server asks for (Bun's default
// is 10): above the Whisper deadline (130 s); Bun's own maximum is 255.
export const SLOW_SECONDS = 150;

// How long a `transcribe` may hold a clip before another may claim it again
// (a request that died without giving it back): past the Whisper deadline.
export const CLAIM_TTL_MS = 3 * 60 * 1000;

// How long a live voice session lasts at most, in seconds: the relay's own
// default cap (2 h). Its record stops counting then.
export const VOICE_SESSION_SECONDS = 2 * 60 * 60;

// The room of a conversation's live voice session: one per conversation.
export const roomOf = (conversationId: string) =>
  `conversation-${conversationId}`;

// The participant id of a member in a room (`u-<id>`).
export const participantOf = (viewerId: string) => `u-${viewerId}`;
