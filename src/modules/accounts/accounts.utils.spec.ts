import { describe, expect, test } from "bun:test";
import { fixedClock } from "@softistx/janus";
import {
  assertFreshViewer,
  confirmedUntil,
  FRESH_FOR_MS,
  reasonOf,
} from "./accounts.utils";

const NOW = Date.UTC(2026, 10, 25, 12, 0, 0);
const code = (error: unknown) =>
  (error as { extensions?: { code?: string } }).extensions?.code;

describe("freshness", () => {
  test("a session confirmed less than ten minutes ago is fresh", () => {
    const clock = fixedClock(NOW);
    const at = new Date(NOW - FRESH_FOR_MS + 1000);
    expect(() =>
      assertFreshViewer({ id: "u", sessionAuthenticatedAt: at }, clock),
    ).not.toThrow();
  });

  test("an older one, or none, is step-up-required", () => {
    const clock = fixedClock(NOW);
    const old = new Date(NOW - FRESH_FOR_MS - 1000);
    for (const sessionAuthenticatedAt of [old, null]) {
      try {
        assertFreshViewer({ id: "u", sessionAuthenticatedAt }, clock);
        throw new Error("not refused");
      } catch (error) {
        expect(code(error)).toBe("auth.errors.step-up-required");
      }
    }
  });

  test("confirmedUntil adds the window, and is null without a session", () => {
    const at = new Date(NOW);
    expect(confirmedUntil(at).getTime()).toBe(NOW + FRESH_FOR_MS);
    expect(confirmedUntil(null)).toBeNull();
    expect(confirmedUntil(undefined)).toBeNull();
  });
});

test("reasonOf is the message of an error, else the value as text", () => {
  expect(reasonOf(new Error("boom"))).toBe("boom");
  expect(reasonOf("plain")).toBe("plain");
});
