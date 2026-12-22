import { describe, expect, test } from "bun:test";
import {
  CALL_SECONDS,
  callEndsAt,
  durationOf,
  isLive,
  isParty,
  participantsOf,
  peerIdOf,
  RING_SECONDS,
  ringExpired,
  roomOf,
  screenOf,
  shareClaim,
  shareStop,
} from "./calls.rules";

const call = { callerId: "a", calleeId: "b" };
const t0 = new Date("2026-12-08T12:00:00Z");

describe("calls rules", () => {
  test("the room and the participants", () => {
    expect(roomOf("abc")).toBe("c-abc");
    expect(participantsOf(call, "a")).toEqual({ user: "u-a", peerUser: "u-b" });
    expect(participantsOf(call, "b")).toEqual({ user: "u-b", peerUser: "u-a" });
  });

  test("parties and peers", () => {
    expect(isParty(call, "a")).toBe(true);
    expect(isParty(call, "c")).toBe(false);
    expect(peerIdOf(call, "a")).toBe("b");
    expect(peerIdOf(call, "b")).toBe("a");
  });

  test("a call rings 30 seconds", () => {
    const at = (s: number) => new Date(t0.getTime() + s * 1000);
    expect(ringExpired(t0, at(RING_SECONDS - 1))).toBe(false);
    expect(ringExpired(t0, at(RING_SECONDS))).toBe(true);
  });

  test("live states and the end of the session", () => {
    expect(isLive("RINGING")).toBe(true);
    expect(isLive("ACTIVE")).toBe(true);
    expect(isLive("MISSED")).toBe(false);
    expect(callEndsAt({ createdAt: t0, answeredAt: null }).getTime()).toBe(
      t0.getTime() + CALL_SECONDS * 1000,
    );
    const answered = new Date(t0.getTime() + 10_000);
    expect(callEndsAt({ createdAt: t0, answeredAt: answered }).getTime()).toBe(
      answered.getTime() + CALL_SECONDS * 1000,
    );
  });

  test("the duration runs from the answer to the end", () => {
    const answeredAt = new Date("2026-12-08T12:00:00Z");
    expect(
      durationOf({
        answeredAt,
        endedAt: new Date("2026-12-08T12:01:05.900Z"),
      }),
    ).toBe(65);
    expect(durationOf({ answeredAt, endedAt: null })).toBeNull();
    expect(durationOf({ answeredAt: null, endedAt: answeredAt })).toBeNull();
  });
});

describe("screen share", () => {
  test("the screen has its own broadcast", () => {
    expect(screenOf("u-a")).toBe("u-a-screen");
  });

  test("a free share is taken, one's own kept, another's only replaced", () => {
    expect(shareClaim(null, "a", false)).toBe("claim");
    expect(shareClaim(undefined, "a", false)).toBe("claim");
    expect(shareClaim("a", "a", true)).toBe("keep");
    expect(shareClaim("b", "a", false)).toBe("taken");
    expect(shareClaim("b", "a", true)).toBe("claim");
  });

  test("the sharer or a moderator stops a share", () => {
    expect(shareStop(null, "a", true)).toBe("none");
    expect(shareStop("a", "a", false)).toBe("stop");
    expect(shareStop("b", "a", false)).toBe("refused");
    expect(shareStop("b", "a", true)).toBe("stop");
  });
});
