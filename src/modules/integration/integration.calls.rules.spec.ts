import { describe, expect, test } from "bun:test";
import {
  addedParticipants,
  durationOf,
  EXPIRE_AFTER_MS,
  expired,
  joinGrant,
  normalParticipants,
  othersOf,
  participantKey,
  removedKeys,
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

const host = (sub: string) => ({ ...person(sub), role: "HOST" as const });
const crowd = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => person(`g${from + i}`));

describe("class participants", () => {
  test("a class holds 1 to 250 distinct people with a host", () => {
    expect(normalParticipants([host("t")], "CLASS")).toHaveLength(1);
    expect(
      normalParticipants([host("t"), ...crowd(249)], "CLASS"),
    ).toHaveLength(250);
    expect(normalParticipants([host("t"), ...crowd(250)], "CLASS")).toBeNull();
    expect(normalParticipants(crowd(3), "CLASS")).toBeNull();
    expect(normalParticipants([host("t"), host("t")], "CLASS")).toBeNull();
    expect(normalParticipants([], "CLASS")).toBeNull();
  });

  test("a meeting keeps 2 to 8 whatever the roles", () => {
    expect(normalParticipants([host("t")])).toBeNull();
    expect(normalParticipants(crowd(2), "MEETING")).toHaveLength(2);
  });
});

describe("roster changes", () => {
  const current = normalParticipants([host("t"), person("a")], "CLASS") ?? [];

  test("adding refuses none, over 100, repeats, people already listed and past 250", () => {
    expect(addedParticipants(current, crowd(2, 10))).toHaveLength(2);
    expect(addedParticipants(current, [])).toBeNull();
    expect(addedParticipants(current, crowd(101))).toBeNull();
    expect(addedParticipants(current, [person("b"), person("b")])).toBeNull();
    expect(addedParticipants(current, [person("a")])).toBeNull();
    const full = normalParticipants([host("t"), ...crowd(249)], "CLASS") ?? [];
    expect(addedParticipants(full, [person("x")])).toBeNull();
    expect(addedParticipants(full.slice(1), [person("x")])).toHaveLength(1);
  });

  test("removing names listed people once and keeps a host", () => {
    const a = { iss: person("a").iss, sub: "a" };
    const t = { iss: person("t").iss, sub: "t" };
    expect(removedKeys(current, [a])).toEqual({
      keys: [participantKey(a.iss, "a")],
    });
    expect(removedKeys(current, [t])).toEqual({ refused: "last-host" });
    expect(removedKeys(current, [])).toEqual({ refused: "unknown" });
    expect(removedKeys(current, [a, a])).toEqual({ refused: "unknown" });
    expect(removedKeys(current, [{ iss: a.iss, sub: "zz" }])).toEqual({
      refused: "unknown",
    });
  });
});

describe("what a join grants", () => {
  const meeting = (kind: "AUDIO" | "VIDEO") => ({
    kind,
    mode: "MEETING" as const,
    floor: [],
    participants: normalParticipants([host("t"), person("a")]) ?? [],
  });
  const klass = (hosts: number) => ({
    kind: "VIDEO" as const,
    mode: "CLASS" as const,
    floor: [],
    participants:
      normalParticipants(
        [
          ...Array.from({ length: hosts }, (_, i) => host(`h${i}`)),
          person("s"),
        ],
        "CLASS",
      ) ?? [],
  });
  const key = (sub: string) => participantKey(person(sub).iss, sub);

  test("a meeting publishes the microphone, and the camera when video", () => {
    const call = meeting("VIDEO");
    expect(joinGrant(call, key("t"))).toEqual({
      pubs: [key("t")],
      subs: [key("a")],
      publish: ["AUDIO", "VIDEO"],
      screenUser: null,
      peerUsers: [key("a")],
    });
    expect(joinGrant(meeting("AUDIO"), key("t")).publish).toEqual(["AUDIO"]);
  });

  test("a class host publishes camera and screen and hears the room", () => {
    expect(joinGrant(klass(2), key("h0"))).toEqual({
      pubs: [key("h0"), `${key("h0")}-screen`],
      subs: ["*"],
      publish: ["AUDIO", "VIDEO", "SCREEN"],
      screenUser: `${key("h0")}-screen`,
      peerUsers: [key("h1"), key("s")],
    });
  });

  test("a class guest publishes nothing and hears the hosts", () => {
    expect(joinGrant(klass(2), key("s"))).toEqual({
      pubs: [],
      subs: [
        key("h0"),
        `${key("h0")}-screen`,
        key("h1"),
        `${key("h1")}-screen`,
      ],
      publish: [],
      screenUser: null,
      peerUsers: [key("h0"), key("h1")],
    });
  });

  test("past 16 hosts a guest hears the room, to stay under the relay's 32 paths", () => {
    const grant = joinGrant(klass(17), key("s"));
    expect(grant.subs).toEqual(["*"]);
    expect(grant.peerUsers).toHaveLength(17);
  });

  test("a guest holding the floor publishes what it grants and hears the other holders", () => {
    const call = {
      ...klass(1),
      participants:
        normalParticipants([host("h0"), person("s"), person("u")], "CLASS") ??
        [],
      floor: [
        {
          key: key("s"),
          iss: "i",
          sub: "s",
          media: ["AUDIO" as const, "SCREEN" as const],
          since: new Date(),
        },
        {
          key: key("u"),
          iss: "i",
          sub: "u",
          media: ["AUDIO" as const],
          since: new Date(),
        },
      ],
    };
    const grant = joinGrant(call, key("s"));
    expect(grant.pubs).toEqual([key("s"), `${key("s")}-screen`]);
    expect(grant.publish).toEqual(["AUDIO", "SCREEN"]);
    expect(grant.screenUser).toBe(`${key("s")}-screen`);
    expect(grant.subs).toEqual([
      key("h0"),
      `${key("h0")}-screen`,
      key("u"),
      `${key("u")}-screen`,
    ]);
    expect(grant.peerUsers).toEqual([key("h0"), key("u")]);
  });
});

describe("the configured class ceiling", () => {
  test("a class and its additions stop at it", () => {
    expect(
      normalParticipants([host("t"), ...crowd(2)], "CLASS", 3),
    ).toHaveLength(3);
    expect(normalParticipants([host("t"), ...crowd(3)], "CLASS", 3)).toBeNull();
    const current =
      normalParticipants([host("t"), person("a")], "CLASS", 3) ?? [];
    expect(addedParticipants(current, [person("b")], 3)).toHaveLength(1);
    expect(
      addedParticipants(current, [person("b"), person("c")], 3),
    ).toBeNull();
  });
});
