import { describe, expect, test } from "bun:test";
import {
  APPLY_CAPS,
  detectKind,
  fitsField,
  parseAnswer,
  requestIssues,
  TRANSLATION_MARK,
  titleOf,
} from "./generations.rules";

describe("detectKind", () => {
  test("tells an image prompt by its words, in English and French", () => {
    expect(detectKind("A midjourney prompt for a knight")).toBe("image-prompt");
    expect(detectKind("Write an image prompt of a cat")).toBe("image-prompt");
    expect(detectKind("Un prompt d'image pour une elfe")).toBe("image-prompt");
    expect(detectKind("un prompt pour une photo de profil")).toBe(
      "image-prompt",
    );
  });

  test("takes anything else for a text", () => {
    expect(detectKind("A bio for a baker")).toBe("text");
    expect(detectKind("Une histoire de pirates")).toBe("text");
  });
});

describe("titleOf", () => {
  test("is the first line of the request", () => {
    expect(titleOf("  A bio\nfor a baker")).toBe("A bio");
  });

  test("cuts a long line at a word", () => {
    const title = titleOf(`${"word ".repeat(40)}end`);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title.endsWith("…")).toBe(true);
    expect(title.endsWith(" …")).toBe(false);
  });
});

describe("requestIssues", () => {
  test("refuses a blank request and a blank instruction", () => {
    expect(requestIssues({ request: "  ", instruction: "" })).toEqual([
      { path: "request", code: "validation.errors.required" },
      { path: "instruction", code: "validation.errors.required" },
    ]);
  });

  test("leaves out what is not given", () => {
    expect(requestIssues({})).toEqual([]);
    expect(requestIssues({ request: "ok" })).toEqual([]);
  });
});

describe("parseAnswer", () => {
  test("an empty answer is nothing", () => {
    expect(parseAnswer("  \n", "text")).toBeNull();
  });

  test("a text is the whole answer, trimmed", () => {
    expect(parseAnswer(" Hello. ", "text")).toEqual({
      text: "Hello.",
      translation: null,
    });
  });

  test("an image prompt splits at the mark", () => {
    expect(
      parseAnswer(
        `A knight\n${TRANSLATION_MARK}\nUn chevalier`,
        "image-prompt",
      ),
    ).toEqual({ text: "A knight", translation: "Un chevalier" });
  });

  test("an image prompt without the mark has no translation", () => {
    expect(parseAnswer("A knight", "image-prompt")).toEqual({
      text: "A knight",
      translation: null,
    });
  });

  test("an image prompt that is only a translation is nothing", () => {
    expect(
      parseAnswer(`${TRANSLATION_MARK} Un chevalier`, "image-prompt"),
    ).toBeNull();
  });
});

describe("fitsField", () => {
  test("holds a text to the cap of the field", () => {
    expect(fitsField("a".repeat(APPLY_CAPS.greeting), "greeting")).toBe(true);
    expect(fitsField("a".repeat(APPLY_CAPS.greeting + 1), "greeting")).toBe(
      false,
    );
  });
});
