import { describe, expect, test } from "bun:test";
import {
  floorMedia,
  floorPubs,
  guestSubs,
  MAX_FLOOR,
  mutedMedia,
  planGrant,
} from "./integration.calls.floor.rules";
import type { IntegrationCallDocument } from "./integration.calls.model";

const now = new Date("2027-01-12T10:00:00Z");
const person = (key: string, role: "HOST" | "GUEST") => ({
  key,
  iss: "app",
  sub: key,
  displayName: key,
  role,
  firstJoinAt: null,
  lastJoinAt: null,
  sessions: [],
});
const call = (
  floor: IntegrationCallDocument["floor"] = [],
): Pick<IntegrationCallDocument, "participants" | "floor"> => ({
  participants: [
    person("h1", "HOST"),
    person("g1", "GUEST"),
    ...Array.from({ length: 8 }, (_, i) => person(`x${i}`, "GUEST")),
  ],
  floor,
});

describe("floorMedia", () => {
  test("keeps each medium once, in a fixed order", () => {
    expect(floorMedia(["SCREEN", "AUDIO", "AUDIO"])).toEqual([
      "AUDIO",
      "SCREEN",
    ]);
  });
  test("is null for none", () => {
    expect(floorMedia([])).toBeNull();
  });
});

describe("floorPubs", () => {
  test("names the user for sound or picture and the screen path", () => {
    expect(floorPubs("g1", ["AUDIO", "SCREEN"])).toEqual(["g1", "g1-screen"]);
    expect(floorPubs("g1", ["SCREEN"])).toEqual(["g1-screen"]);
    expect(floorPubs("g1", ["VIDEO"])).toEqual(["g1"]);
  });
});

describe("guestSubs", () => {
  test("lists the hosts and the holders", () => {
    expect(guestSubs(["h1"], ["g1"], 16)).toEqual([
      "h1",
      "h1-screen",
      "g1",
      "g1-screen",
    ]);
  });
  test("falls back to the whole room past the relay's cap", () => {
    const holders = ["a", "b", "c", "d", "e", "f"];
    const hosts = Array.from({ length: 11 }, (_, i) => `h${i}`);
    expect(guestSubs(hosts, holders, 16)).toEqual(["*"]);
    expect(guestSubs(["h"], [], 0)).toEqual(["*"]);
  });
});

describe("planGrant", () => {
  test("a host gives the floor to a guest", () => {
    expect(planGrant(call(), "h1", "g1", ["AUDIO"], now)).toEqual({
      floor: { key: "g1", iss: "app", sub: "g1", media: ["AUDIO"], since: now },
    });
  });
  test("refuses a caller who is not a host", () => {
    expect(planGrant(call(), "g1", "x0", ["AUDIO"], now)).toEqual({
      refused: "not-host",
    });
  });
  test("refuses someone not listed, a host, and no media", () => {
    expect(planGrant(call(), "h1", "zz", ["AUDIO"], now)).toEqual({
      refused: "not-listed",
    });
    expect(planGrant(call(), "h1", "h1", ["AUDIO"], now)).toEqual({
      refused: "host",
    });
    expect(planGrant(call(), "h1", "g1", [], now)).toEqual({
      refused: "media",
    });
  });
  test("refuses a seventh guest but lets a holder change media", () => {
    const held = Array.from({ length: MAX_FLOOR }, (_, i) => ({
      key: `x${i}`,
      iss: "app",
      sub: `x${i}`,
      media: ["AUDIO" as const],
      since: now,
    }));
    expect(planGrant(call(held), "h1", "g1", ["AUDIO"], now)).toEqual({
      refused: "full",
    });
    expect(planGrant(call(held), "h1", "x0", ["VIDEO"], now)).toMatchObject({
      floor: { key: "x0", media: ["VIDEO"] },
    });
  });
});

describe("mutedMedia", () => {
  test("removes the muted media, null when none is left", () => {
    expect(mutedMedia(["AUDIO", "VIDEO"], ["AUDIO"])).toEqual(["VIDEO"]);
    expect(mutedMedia(["AUDIO"], ["AUDIO", "SCREEN"])).toBeNull();
  });
});
