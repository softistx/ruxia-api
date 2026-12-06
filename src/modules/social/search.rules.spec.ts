import { describe, expect, test } from "bun:test";
import { blindWord } from "../../config/search";
import {
  cleanQuery,
  nameMatches,
  normalizeWord,
  SEARCH_SNIPPET_MAX,
  snippetOf,
  wordsOf,
} from "./search.rules";

describe("search rules", () => {
  test("words lose case and accents", () => {
    expect(normalizeWord("Été")).toBe("ete");
  });

  test("a text is cut into distinct words of two to forty letters", () => {
    expect(wordsOf("Salut, salut! Ça va à 2 h ?", 10)).toEqual([
      "salut",
      "ca",
      "va",
    ]);
    expect(wordsOf("un deux trois", 2)).toEqual(["un", "deux"]);
    expect(wordsOf("x".repeat(41), 5)).toEqual([]);
  });

  test("a query is trimmed, bounded and at least two characters", () => {
    expect(cleanQuery(" a ")).toBeNull();
    expect(cleanQuery("  ab   cd ")).toBe("ab cd");
    expect(cleanQuery("x".repeat(500))?.length).toBe(100);
  });

  test("a snippet is cut with an ellipsis", () => {
    expect(snippetOf("a   b")).toBe("a b");
    const cut = snippetOf("x".repeat(500));
    expect(cut.length).toBe(SEARCH_SNIPPET_MAX);
    expect(cut.endsWith("…")).toBe(true);
  });

  test("a name matches by the start of a word, a handle with its @", () => {
    expect(nameMatches("eli", "Élise Martin")).toBe(true);
    expect(nameMatches("mar", "Élise Martin")).toBe(true);
    expect(nameMatches("@bob", "Robert", "bob_77")).toBe(true);
    expect(nameMatches("ise", "Élise")).toBe(false);
    expect(nameMatches("@", "x")).toBe(false);
  });

  test("a blind word is a stable keyed hash, never the word", () => {
    expect(blindWord("salut")).toBe(blindWord("salut"));
    expect(blindWord("salut")).not.toBe(blindWord("salue"));
    expect(blindWord("salut")).not.toContain("salut");
  });
});
