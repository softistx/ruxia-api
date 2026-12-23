import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found`: no such
// call for the member, or no friend to call (a stranger, a blocked pair, the
// member themselves). `busy`: a party is already in a ringing or active call.
// `not-ringing`: the call is no longer ringing, or is not the member's to
// answer. `not-active`: the call is not in progress yet. `ended`: the call is
// over. `invalid-cursor`: a page cursor of another list. `too-many-starts`:
// more than 10 calls started in a minute. `unavailable`: live media is not configured (no relay or key), or the
// relay refused. Group call rooms add `room-full` (8 people are in it),
// `removed` (a moderator removed the member from it), `not-moderator` (the
// member may not mute, remove or end) and `not-participant` (nobody of that id
// is in the room). `share-taken`: someone else is sharing their screen.
// `transcription-unavailable`: no transcribing agent, or it refused.
// `too-many-transcriptions`: more than 10 transcriptions started in a minute.
// `invalid-language`: not a language tag. `assistant-taken`: another assistant
// is already in the call. `assistant-not-allowed`: this persona cannot be
// invited here. `assistant-not-manager`: only who invited the assistant, a
// moderator or a party of a 1:1 may do that. `too-many-assistants`: more than
// 10 invitations in a minute.
export const codes = defineCodes("calls", [
  "not-found",
  "busy",
  "not-ringing",
  "not-active",
  "ended",
  "invalid-cursor",
  "too-many-starts",
  "unavailable",
  "room-full",
  "removed",
  "not-moderator",
  "not-participant",
  "share-taken",
  "transcription-unavailable",
  "too-many-transcriptions",
  "invalid-language",
  "assistant-taken",
  "assistant-not-allowed",
  "assistant-not-manager",
  "too-many-assistants",
]);

export const callNotFound = () =>
  fail("calls.errors.not-found", { status: 404 });

export const callBusy = () => fail("calls.errors.busy", { status: 409 });

export const callNotRinging = () =>
  fail("calls.errors.not-ringing", { status: 409 });

export const callNotActive = () =>
  fail("calls.errors.not-active", { status: 409 });

export const callEnded = () => fail("calls.errors.ended", { status: 410 });

export const callsUnavailable = () =>
  fail("calls.errors.unavailable", { status: 503 });

export const roomFull = () => fail("calls.errors.room-full", { status: 409 });

export const callRemoved = () => fail("calls.errors.removed", { status: 403 });

export const notModerator = () =>
  fail("calls.errors.not-moderator", { status: 403 });

export const notInCall = () =>
  fail("calls.errors.not-participant", { status: 404 });

export const shareTaken = () =>
  fail("calls.errors.share-taken", { status: 409 });

// A cursor that does not belong to the calls list.
export const callsInvalidCursor = () =>
  fail("calls.errors.invalid-cursor", { status: 400 });

// Past the limit of call starts: when to try again.
export const tooManyStarts = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("calls.errors.too-many-starts", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a call start against the account's limit; a refusal is 429.
export async function limitedStart(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyStarts(error.retryAfter);
    throw error;
  }
}

export const transcriptionUnavailable = () =>
  fail("calls.errors.transcription-unavailable", { status: 503 });

export const invalidLanguage = () =>
  fail("calls.errors.invalid-language", {
    status: 422,
    extensions: { field: "language" },
  });

// Counts a transcription start against the account's limit; a refusal is 429.
export async function limitedTranscription(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (!(error instanceof Throttled)) throw error;
    const params = retryParams(error.retryAfter);
    throw fail("calls.errors.too-many-transcriptions", {
      status: 429,
      params,
      extensions: params,
    });
  }
}

export const assistantTaken = () =>
  fail("calls.errors.assistant-taken", { status: 409 });

export const assistantNotAllowed = () =>
  fail("calls.errors.assistant-not-allowed", { status: 403 });

export const assistantNotManager = () =>
  fail("calls.errors.assistant-not-manager", { status: 403 });

// Counts an invitation against the account's limit; a refusal is 429.
export async function limitedAssistant(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (!(error instanceof Throttled)) throw error;
    const params = retryParams(error.retryAfter);
    throw fail("calls.errors.too-many-assistants", {
      status: 429,
      params,
      extensions: params,
    });
  }
}
