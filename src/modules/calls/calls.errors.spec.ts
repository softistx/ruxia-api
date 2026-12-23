import { describe, expect, test } from "bun:test";
import { Throttled } from "../../limits/ports";
import {
  assistantNotAllowed,
  assistantNotManager,
  assistantTaken,
  callBusy,
  callEnded,
  callNotActive,
  callNotFound,
  callNotRinging,
  callRemoved,
  callsInvalidCursor,
  callsUnavailable,
  codes,
  invalidLanguage,
  limitedAssistant,
  limitedStart,
  limitedTranscription,
  notInCall,
  notModerator,
  roomFull,
  shareTaken,
  tooManyStarts,
  transcriptionUnavailable,
} from "./calls.errors";

const code = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["code"];
const status = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("calls errors", () => {
  test("each refusal has its code and status", () => {
    expect(
      [
        callNotFound(),
        callBusy(),
        callNotRinging(),
        callNotActive(),
        callEnded(),
        callsInvalidCursor(),
        tooManyStarts(61),
        callsUnavailable(),
        roomFull(),
        callRemoved(),
        notModerator(),
        notInCall(),
        shareTaken(),
        transcriptionUnavailable(),
        invalidLanguage(),
        assistantTaken(),
        assistantNotAllowed(),
        assistantNotManager(),
      ].map((error) => [code(error), status(error)]),
    ).toEqual([
      ["calls.errors.not-found", { status: 404 }],
      ["calls.errors.busy", { status: 409 }],
      ["calls.errors.not-ringing", { status: 409 }],
      ["calls.errors.not-active", { status: 409 }],
      ["calls.errors.ended", { status: 410 }],
      ["calls.errors.invalid-cursor", { status: 400 }],
      ["calls.errors.too-many-starts", { status: 429 }],
      ["calls.errors.unavailable", { status: 503 }],
      ["calls.errors.room-full", { status: 409 }],
      ["calls.errors.removed", { status: 403 }],
      ["calls.errors.not-moderator", { status: 403 }],
      ["calls.errors.not-participant", { status: 404 }],
      ["calls.errors.share-taken", { status: 409 }],
      ["calls.errors.transcription-unavailable", { status: 503 }],
      ["calls.errors.invalid-language", { status: 422 }],
      ["calls.errors.assistant-taken", { status: 409 }],
      ["calls.errors.assistant-not-allowed", { status: 403 }],
      ["calls.errors.assistant-not-manager", { status: 403 }],
    ]);
  });

  test("a throttled transcription start is a 429", async () => {
    await expect(
      limitedTranscription(async () => {
        throw new Throttled("transcription-starts", 30);
      }),
    ).rejects.toMatchObject({
      extensions: { code: "calls.errors.too-many-transcriptions" },
    });
    await limitedTranscription(async () => {});
  });

  test("a throttled invitation is a 429", async () => {
    await expect(
      limitedAssistant(async () => {
        throw new Throttled("assistant-invites", 30);
      }),
    ).rejects.toMatchObject({
      extensions: { code: "calls.errors.too-many-assistants" },
    });
    await limitedAssistant(async () => {});
  });

  test("a throttled start is a 429 with its wait in minutes", async () => {
    expect(tooManyStarts(61).extensions["params"]).toEqual({
      retryAfter: 61,
      minutes: 2,
    });
    await expect(
      limitedStart(async () => {
        throw new Throttled("call-starts", 30);
      }),
    ).rejects.toMatchObject({
      extensions: { code: "calls.errors.too-many-starts" },
    });
    await limitedStart(async () => {});
  });

  test("declares its codes", () => {
    expect([...codes]).toEqual([
      "calls.errors.not-found",
      "calls.errors.busy",
      "calls.errors.not-ringing",
      "calls.errors.not-active",
      "calls.errors.ended",
      "calls.errors.invalid-cursor",
      "calls.errors.too-many-starts",
      "calls.errors.unavailable",
      "calls.errors.room-full",
      "calls.errors.removed",
      "calls.errors.not-moderator",
      "calls.errors.not-participant",
      "calls.errors.share-taken",
      "calls.errors.transcription-unavailable",
      "calls.errors.too-many-transcriptions",
      "calls.errors.invalid-language",
      "calls.errors.assistant-taken",
      "calls.errors.assistant-not-allowed",
      "calls.errors.assistant-not-manager",
      "calls.errors.too-many-assistants",
    ]);
  });
});
