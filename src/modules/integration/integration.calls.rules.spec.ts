import { describe, expect, test } from "bun:test";
import {
  durationOf,
  EXPIRE_AFTER_MS,
  expired,
  normalParticipants,
  othersOf,
  participantKey,
  roomOf,
} from "./integration.calls.rules";

const person = (sub: string) => ({
  iss: "https://id.example",
  sub,
  displayName: `Person ${sub}`,
  role: "GUEST" as const,
});

describe("rooms and participant keys", () => {
  test("the room is its own space, a valid broadcast name", () => {
    expect(roomOf("app1", "call1")).toBe("i-app1-call1");
    expect(roomOf("app1", "call1")).not.toMatch(/^(c|conversation)-/);
  });

  test("a key is deterministic, short, name-safe and hides the identity", () => {
    const key = participantKey("https://id.example", "user-42");
    expect(key).toBe(participantKey("https://id.example", "user-42"));
    expect(key).toMatch(/^p-[0-9a-f]{24}$/);
    expect(key).not.toBe(participantKey("https://id.example", "user-43"));
    expect(key).not.toBe(participantKey("https://other.example", "user-42"));
    expect(key).not.toContain("user-42");
  });
});

describe("participants", () => {
  test("2 to 8 distinct people are kept, with their keys and no join yet", () => {
    const stored = normalParticipants([person("a"), person("b")]);
    expect(stored).toHaveLength(2);
    expect(stored?.[0]).toMatchObject({
      key: participantKey("https://id.example", "a"),
      firstJoinAt: null,
      lastJoinAt: null,
    });
  });

  test("fewer than 2, more than 8, a repeat or a blank name are refused", () => {
    expect(normalParticipants([person("a")])).toBeNull();
    expect(
      normalParticipants(
        Array.from({ length: 9 }, (_, i) => person(String(i))),
      ),
    ).toBeNull();
    expect(
      normalParticipants(
        Array.from({ length: 8 }, (_, i) => person(String(i))),
      ),
    ).toHaveLength(8);
    expect(normalParticipants([person("a"), person("a")])).toBeNull();
    expect(
      normalParticipants([person("a"), { ...person("b"), displayName: " " }]),
    ).toBeNull();
  });

  test("the others are every key but one's own", () => {
    const participants = normalParticipants([
      person("a"),
      person("b"),
      person("c"),
    ]) as NonNullable<ReturnType<typeof normalParticipants>>;
    const [a, b, c] = participants.map((p) => p.key);
    expect(othersOf({ participants }, a as string)).toEqual([
      b as string,
      c as string,
    ]);
  });
});

describe("duration and expiry", () => {
  const t0 = new Date("2027-01-10T10:00:00Z");
  test("duration runs from the first join to the end", () => {
    expect(durationOf({ firstJoinAt: null, endedAt: t0 })).toBeNull();
    expect(durationOf({ firstJoinAt: t0, endedAt: null })).toBeNull();
    expect(
      durationOf({ firstJoinAt: t0, endedAt: new Date(t0.getTime() + 61_900) }),
    ).toBe(61);
  });

  test("a call is expired after a day of no join", () => {
    expect(expired(t0, new Date(t0.getTime() + EXPIRE_AFTER_MS - 1))).toBe(
      false,
    );
    expect(expired(t0, new Date(t0.getTime() + EXPIRE_AFTER_MS))).toBe(true);
  });
});
