import { describe, expect, test } from "bun:test";
import {
  concealed,
  expiryOf,
  hasOpened,
  isEphemeral,
  isLive,
  liveFilter,
  mayPlayOnce,
  VIEW_ONCE_GRACE_MS,
  VIEW_ONCE_MAX_MS,
} from "./ephemeral.rules";

const now = new Date("2026-12-06T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("ephemeral rules", () => {
  test("a timer sets the expiry, no timer leaves none", () => {
    expect(expiryOf("OFF", false, now)).toBeNull();
    expect(expiryOf("DAY", false, now)?.getTime()).toBe(now.getTime() + DAY);
    expect(expiryOf("WEEK", false, now)?.getTime()).toBe(
      now.getTime() + 7 * DAY,
    );
  });

  test("a view-once message lives a week at most", () => {
    expect(expiryOf("OFF", true, now)?.getTime()).toBe(
      now.getTime() + VIEW_ONCE_MAX_MS,
    );
    expect(expiryOf("DAY", true, now)?.getTime()).toBe(now.getTime() + DAY);
  });

  test("ephemeral means a timer or view once", () => {
    expect(isEphemeral({ expiresAt: null, viewOnce: false })).toBe(false);
    expect(isEphemeral({ expiresAt: now, viewOnce: false })).toBe(true);
    expect(isEphemeral({ expiresAt: null, viewOnce: true })).toBe(true);
  });

  test("a message is live until its expiry", () => {
    expect(isLive({ expiresAt: null }, now)).toBe(true);
    expect(isLive({ expiresAt: new Date(now.getTime() + 1) }, now)).toBe(true);
    expect(isLive({ expiresAt: now }, now)).toBe(false);
    expect(liveFilter(now).$or).toHaveLength(2);
  });

  test("view once hides the content from everyone but the sender", () => {
    const message = { viewOnce: true, senderId: "a" };
    expect(concealed(message, "b")).toBe(true);
    expect(concealed(message, "a")).toBe(false);
    expect(concealed({ viewOnce: false, senderId: "a" }, "b")).toBe(false);
  });

  test("only the open that recorded a view reads again", () => {
    const message = { views: [{ memberId: "b" }] };
    expect(hasOpened(message, "b")).toBe(true);
    expect(hasOpened(message, "c")).toBe(false);
  });

  test("a clip plays for its length plus a grace after the open", () => {
    const message = { views: [{ memberId: "b", at: now }], voiceSeconds: 10 };
    const end = now.getTime() + 10_000 + VIEW_ONCE_GRACE_MS;
    expect(mayPlayOnce(message, "b", new Date(end))).toBe(true);
    expect(mayPlayOnce(message, "b", new Date(end + 1))).toBe(false);
    expect(mayPlayOnce(message, "c", now)).toBe(false);
  });
});
