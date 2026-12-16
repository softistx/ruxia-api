import { describe, expect, test } from "bun:test";
import type { IntegrationCallSession } from "./integration.calls.model";
import {
  connectedSeconds,
  isConnected,
  openSession,
  parseRoom,
} from "./integration.calls.presence.rules";

const A = "a".repeat(24);
const C = "0123456789abcdef01234567";
const t = (s: number) => new Date(1_000_000 + s * 1000);
const session = (
  id: string,
  openedAt: Date | null,
  closedAt: Date | null,
): IntegrationCallSession => ({ id, openedAt, closedAt, reason: null });

describe("parseRoom", () => {
  test("reads an integration room", () => {
    expect(parseRoom(`i-${A}-${C}`)).toEqual({ appId: A, callId: C });
  });
  test("an app id may hold hyphens", () => {
    expect(parseRoom(`i-test-a-1-${C}`)).toEqual({
      appId: "test-a-1",
      callId: C,
    });
  });
  test("ignores any other room", () => {
    expect(parseRoom(`c-${C}`)).toBeNull();
    expect(parseRoom(`conversation-${C}`)).toBeNull();
    expect(parseRoom(`i-${A}-nothex`)).toBeNull();
    expect(parseRoom(`i--${C}`)).toBeNull();
    expect(parseRoom(`xi-${A}-${C}`)).toBeNull();
  });
});

describe("attendance", () => {
  test("reconnections add up and an open session counts up to now", () => {
    const sessions = [
      session("1", t(0), t(60)),
      session("2", t(100), t(130)),
      session("3", t(200), null),
    ];
    expect(connectedSeconds(sessions, t(250))).toBe(60 + 30 + 50);
    expect(isConnected(sessions)).toBe(true);
    expect(openSession(sessions)?.id).toBe("3");
  });
  test("a closed-first session counts nothing and is not connected", () => {
    const sessions = [session("1", null, t(5))];
    expect(connectedSeconds(sessions, t(99))).toBe(0);
    expect(isConnected(sessions)).toBe(false);
    expect(openSession(sessions)).toBeNull();
  });
  test("no session is zero seconds", () => {
    expect(connectedSeconds([], t(1))).toBe(0);
    expect(isConnected([])).toBe(false);
  });
});
