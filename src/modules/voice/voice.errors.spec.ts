import { describe, expect, test } from "bun:test";
import { Throttled } from "../../limits/ports";
import {
  clipNotFound,
  clipTooLong,
  codes,
  limitedSession,
  limitedSpeech,
  limitedTranscription,
  messageNotReady,
  messageTooLong,
  noSpeech,
  nothingToSay,
  voiceUnavailable,
} from "./voice.errors";

const code = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["code"];
const status = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("voice errors", () => {
  test("each refusal has its code and status", () => {
    expect([code(voiceUnavailable()), status(voiceUnavailable())]).toEqual([
      "voice.errors.unavailable",
      { status: 503 },
    ]);
    expect(status(clipNotFound())).toEqual({ status: 404 });
    expect(status(nothingToSay())).toEqual({ status: 422 });
    expect(status(messageNotReady())).toEqual({ status: 409 });
  });

  test("the long ones carry their bound", () => {
    expect(clipTooLong().extensions["params"]).toEqual({ max: 5 });
    expect(messageTooLong().extensions["params"]).toEqual({ max: 5000 });
  });

  test("declares its ten codes", () => {
    expect([...codes]).toEqual([
      "voice.errors.unavailable",
      "voice.errors.clip-not-found",
      "voice.errors.clip-too-long",
      "voice.errors.no-speech",
      "voice.errors.nothing-to-say",
      "voice.errors.message-not-ready",
      "voice.errors.message-too-long",
      "voice.errors.too-many-transcriptions",
      "voice.errors.too-many-speeches",
      "voice.errors.too-many-sessions",
    ]);
  });
});

describe("limitedTranscription and limitedSpeech", () => {
  test("pass when the limit allows", async () => {
    await limitedTranscription(async () => {});
    await limitedSpeech(async () => {});
  });

  test("turn a Throttled into a 429 with the wait", async () => {
    const throttled = () => Promise.reject(new Throttled("transcriptions", 90));
    const a = await limitedTranscription(throttled).catch((e) => e);
    expect(code(a)).toBe("voice.errors.too-many-transcriptions");
    expect(status(a)).toEqual({ status: 429 });
    expect(a.extensions["params"]).toEqual({ retryAfter: 90, minutes: 2 });
    const b = await limitedSpeech(throttled).catch((e) => e);
    expect(code(b)).toBe("voice.errors.too-many-speeches");
  });

  test("let any other failure through", async () => {
    const boom = new Error("boom");
    expect(limitedSpeech(() => Promise.reject(boom))).rejects.toBe(boom);
  });
});

describe("noSpeech", () => {
  test("is 422 voice.errors.no-speech", () => {
    const error = noSpeech();
    expect(code(error)).toBe("voice.errors.no-speech");
    expect(status(error)).toEqual({ status: 422 });
  });
});

describe("limitedSession", () => {
  test("a refusal is the sessions' 429 with its wait, anything else passes through", async () => {
    const error = await limitedSession(async () => {
      throw new Throttled("voice-sessions", 90);
    }).catch((e) => e);
    expect([code(error), status(error)]).toEqual([
      "voice.errors.too-many-sessions",
      { status: 429 },
    ]);
    expect(error.extensions["params"]).toEqual({ retryAfter: 90, minutes: 2 });
    await expect(
      limitedSession(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await limitedSession(async () => {});
  });
});
