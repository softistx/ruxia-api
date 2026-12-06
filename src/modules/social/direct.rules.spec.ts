import { describe, expect, test } from "bun:test";
import {
  defaultVisibility,
  effective,
  GHOST_HOUR_MS,
  isOnline,
  isReaction,
  ONLINE_WINDOW_MS,
  seen,
} from "./direct.rules";

const now = new Date("2026-12-06T12:00:00Z");

describe("direct rules", () => {
  test("only the emoji set reacts", () => {
    expect(isReaction("👍")).toBe(true);
    expect(isReaction("💩")).toBe(false);
  });

  test("a ghost shows nothing, until its hour ends", () => {
    const ghost = {
      ...defaultVisibility,
      ghost: true,
      ghostUntil: new Date(now.getTime() + GHOST_HOUR_MS),
    };
    expect(effective(ghost, now)).toEqual({
      presence: false,
      typing: false,
      receipts: false,
    });
    const later = new Date(now.getTime() + GHOST_HOUR_MS + 1);
    expect(effective(ghost, later).presence).toBe(true);
    expect(effective({ ...ghost, ghostUntil: null }, later).presence).toBe(
      false,
    );
  });

  test("a signal is reciprocal: hiding mine hides theirs", () => {
    const hider = { ...defaultVisibility, showTyping: false };
    expect(seen(defaultVisibility, defaultVisibility, now, "typing")).toBe(
      true,
    );
    expect(seen(hider, defaultVisibility, now, "typing")).toBe(false);
    expect(seen(defaultVisibility, hider, now, "typing")).toBe(false);
    expect(seen(hider, defaultVisibility, now, "receipts")).toBe(true);
  });

  test("online means seen within the window", () => {
    expect(isOnline(null, now)).toBe(false);
    expect(isOnline(new Date(now.getTime() - ONLINE_WINDOW_MS + 1), now)).toBe(
      true,
    );
    expect(isOnline(new Date(now.getTime() - ONLINE_WINDOW_MS), now)).toBe(
      false,
    );
  });
});
