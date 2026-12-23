import { describe, expect, test } from "bun:test";
import { addressedTo, wakeNameOf, wakeNamesOf } from "./calls.assistant.rules";

describe("wake names", () => {
  test("are the full name and its first word, folded", () => {
    expect(wakeNamesOf({ name: "Zoé  Martin" })).toEqual(["zoe martin", "zoe"]);
    expect(wakeNameOf({ name: "Zoé Martin" })).toBe("Zoé");
  });

  test("need 3 letters", () => {
    expect(wakeNamesOf({ name: "Al" })).toEqual([]);
    expect(wakeNameOf({ name: "Al" })).toBeNull();
    expect(wakeNamesOf({ name: "Al Bot" })).toEqual(["al bot"]);
    expect(wakeNameOf({ name: "Al Bot" })).toBe("Al Bot");
    expect(wakeNameOf({ name: "R2 42" })).toBeNull();
  });
});

describe("addressedTo", () => {
  const names = wakeNamesOf({ name: "Clara" });

  test("hears the name in the first 4 words, whatever its accents", () => {
    expect(addressedTo("Dis donc, CLÁRA, tu es là ?", names)).toBe(true);
    expect(addressedTo("on en a parlé avec Clara", names)).toBe(false);
  });

  test("forgives one letter of a long name only", () => {
    expect(addressedTo("Klara, une question", names)).toBe(true);
    expect(addressedTo("Clar une question", names)).toBe(true);
    expect(addressedTo("Kara une question", names)).toBe(false);
    expect(addressedTo("Lia, une question", ["mia"])).toBe(false);
  });

  test("hears a name of several words", () => {
    expect(addressedTo("ok al bot vas-y", ["al bot"])).toBe(true);
    expect(addressedTo("bot al vas-y", ["al bot"])).toBe(false);
  });
});
