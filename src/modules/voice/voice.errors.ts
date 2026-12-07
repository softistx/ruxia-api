import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";
import { CLIP_MAX_SECONDS, SPEECH_MAX_CHARS } from "./voice.rules";

// The module's refusals (CONTEXT.md lists their codes). `unavailable`: the voice
// server is not configured (`WHISPER_URL`, `PIPER_URL`), down, or answered
// nonsense (503). `clip-not-found` covers a clip that does not exist, is
// another member's, or was already transcribed (the admin's included).
// `clip-too-long`: the audio lasts more than five minutes. `no-speech`: the
// voice message holds no words (silence, noise). `nothing-to-say`:
// the message holds no text; `message-not-ready`: it is still being written;
// `message-too-long`: it is past the longest text read aloud.
// `too-many-sessions`: the member started too many live voice sessions (429);
// `unavailable` also covers the live voice agent (no relay, key or agent, or
// the agent did not answer).
export const codes = defineCodes("voice", [
  "unavailable",
  "clip-not-found",
  "clip-too-long",
  "no-speech",
  "nothing-to-say",
  "message-not-ready",
  "message-too-long",
  "too-many-transcriptions",
  "too-many-speeches",
  "too-many-sessions",
]);

export const voiceUnavailable = () =>
  fail("voice.errors.unavailable", { status: 503 });

export const clipNotFound = () =>
  fail("voice.errors.clip-not-found", { status: 404 });

export const clipTooLong = () =>
  fail("voice.errors.clip-too-long", {
    status: 413,
    params: { max: Math.round(CLIP_MAX_SECONDS / 60) },
  });

export const noSpeech = () => fail("voice.errors.no-speech", { status: 422 });

export const nothingToSay = () =>
  fail("voice.errors.nothing-to-say", { status: 422 });

export const messageNotReady = () =>
  fail("voice.errors.message-not-ready", { status: 409 });

export const messageTooLong = () =>
  fail("voice.errors.message-too-long", {
    status: 413,
    params: { max: SPEECH_MAX_CHARS },
  });

// Past the transcriptions' limit: when to try again, in seconds and minutes.
export const tooManyTranscriptions = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("voice.errors.too-many-transcriptions", {
    status: 429,
    params,
    extensions: params,
  });
};

// Past the spoken messages' limit.
export const tooManySpeeches = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("voice.errors.too-many-speeches", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a transcription against the account's limit; a refusal is 429.
export async function limitedTranscription(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled)
      throw tooManyTranscriptions(error.retryAfter);
    throw error;
  }
}

// Counts a spoken message against the account's limit; a refusal is 429.
export async function limitedSpeech(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManySpeeches(error.retryAfter);
    throw error;
  }
}

// Past the live voice sessions' limit: when to try again.
export const tooManySessions = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("voice.errors.too-many-sessions", {
    status: 429,
    params,
    extensions: params,
  });
};

export async function limitedSession(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManySessions(error.retryAfter);
    throw error;
  }
}
