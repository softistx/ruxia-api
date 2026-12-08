import { describe, expect, test } from "bun:test";
import {
  callBusy,
  callEnded,
  callNotActive,
  callNotFound,
  callNotRinging,
  callsUnavailable,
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
        callsUnavailable(),
      ].map((error) => [code(error), status(error)]),
    ).toEqual([
      ["calls.errors.not-found", { status: 404 }],
      ["calls.errors.busy", { status: 409 }],
      ["calls.errors.not-ringing", { status: 409 }],
      ["calls.errors.not-active", { status: 409 }],
      ["calls.errors.ended", { status: 410 }],
      ["calls.errors.unavailable", { status: 503 }],
    ]);
  });
});
