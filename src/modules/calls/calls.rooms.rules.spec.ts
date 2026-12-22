import { describe, expect, test } from "bun:test";
import {
  mayTarget,
  moderates,
  roomDurationOf,
  roomEndsAt,
  roomExpired,
  roomKbps,
  STALE_SECONDS,
  staleOf,
} from "./calls.rooms.rules";
import { CALL_SECONDS } from "./calls.rules";

const t0 = new Date("2026-12-08T12:00:00Z");
const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);

describe("group call rules", () => {
  test("a participant silent for 90 seconds is stale", () => {
    const room = { present: ["a", "b"], seen: { a: at(30) }, createdAt: t0 };
    expect(staleOf(room, at(STALE_SECONDS - 1))).toEqual([]);
    expect(staleOf(room, at(STALE_SECONDS))).toEqual(["b"]);
    expect(staleOf(room, at(STALE_SECONDS + 30))).toEqual(["a", "b"]);
  });

  test("a room lasts the relay's longest session at most", () => {
    expect(roomExpired(t0, at(CALL_SECONDS - 1))).toBe(false);
    expect(roomExpired(t0, at(CALL_SECONDS))).toBe(true);
    expect(roomEndsAt(t0)).toEqual(at(CALL_SECONDS));
  });

  test("video sends less per participant than a 1:1 call", () => {
    expect(roomKbps("VIDEO")).toBe(1000);
    expect(roomKbps("AUDIO")).toBe(2000);
  });

  test("admins moderate, never themselves nor the Cercle's owner", () => {
    expect(moderates("ADMIN")).toBe(true);
    expect(moderates("MEMBER")).toBe(false);
    expect(moderates(null)).toBe(false);
    expect(mayTarget("a", "b", null)).toBe(true);
    expect(mayTarget("a", "a", null)).toBe(false);
    expect(mayTarget("a", "b", "b")).toBe(false);
  });

  test("the duration of an ended room", () => {
    expect(roomDurationOf({ createdAt: t0, endedAt: null })).toBeNull();
    expect(roomDurationOf({ createdAt: t0, endedAt: at(61.5) })).toBe(61);
  });
});
