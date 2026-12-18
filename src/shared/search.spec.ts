import { describe, expect, test } from "bun:test";
import { searchFilter } from "@softistx/mongo/search";

// The filters the search boxes build, checked on a stored text.
describe("typed-field search", () => {
  const matches = (typed: string, text: string) => {
    const filter = searchFilter(typed, { field: ["name"], mode: "raw" });
    const and = (filter["$and"] ?? []) as {
      $or: Record<string, RegExp>[];
    }[];
    return and.every((clause) =>
      clause.$or.some((entry) => entry["name"]?.test(text)),
    );
  };

  test("matches inside a word", () => {
    expect(matches("artin", "Martin")).toBe(true);
  });

  test("matches words in any order and needs every word", () => {
    expect(matches("dupont marie", "Marie Dupont")).toBe(true);
    expect(matches("dupont jean", "Marie Dupont")).toBe(false);
  });

  test("folds accents, case and ligatures of the stored text", () => {
    expect(matches("eleve", "Élève")).toBe(true);
    expect(matches("ECOLE", "école")).toBe(true);
    expect(matches("coeur", "Cœur")).toBe(true);
    expect(matches("strasse", "Straße")).toBe(true);
  });

  test("keeps four words, and nothing searchable gives no filter", () => {
    const four = searchFilter("a b c d e", { field: "x", mode: "raw" });
    expect(JSON.stringify(four).match(/"x"/g)).toHaveLength(4);
    expect(searchFilter("  ", { field: "x", mode: "raw" })).toEqual({});
    expect(searchFilter(null, { field: "x", mode: "raw" })).toEqual({});
  });
});
