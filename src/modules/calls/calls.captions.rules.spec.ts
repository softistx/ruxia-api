import { describe, expect, test } from "bun:test";
import {
  captionOf,
  isAiBudget,
  isCallNotFound,
  sameLanguage,
  translationTargets,
} from "./calls.captions.rules";

const unseal = (context: string, sealed: string) =>
  sealed.startsWith(`${context}|`) ? sealed.slice(context.length + 1) : null;

const sentence = {
  _id: "s1",
  speakerId: "a",
  language: "fr",
  text: "s1|Bonjour",
  startedAt: new Date(0),
  translations: { "en-US": "s1:en-US|Hello" },
};

describe("caption rules", () => {
  test("a region does not make another language", () => {
    expect(sameLanguage("fr-CA", "FR")).toBe(true);
    expect(sameLanguage("fr", "en")).toBe(false);
  });

  test("one target per language, without the source's readers", () => {
    expect(
      translationTargets(
        ["a", "b", "c", "d", "e"],
        { a: "fr-CA", b: "en", c: "es", d: "en" },
        "fr",
      ),
    ).toEqual([
      ["en", ["b", "d"]],
      ["es", ["c"]],
    ]);
    expect(translationTargets(["a"], null, "fr")).toEqual([]);
  });

  test("the kept translation, else what was said", () => {
    expect(captionOf(sentence, "en", unseal)).toMatchObject({
      text: "Hello",
      language: "en-US",
      translated: true,
    });
    for (const language of [null, "es", "fr-BE"]) {
      expect(captionOf(sentence, language, unseal)).toMatchObject({
        text: "Bonjour",
        language: "fr",
        translated: false,
      });
    }
    expect(captionOf({ ...sentence, text: "x" }, null, unseal)).toBeNull();
  });

  test("tells the refusals apart", () => {
    const refused = (code: string) => ({ extensions: { code } });
    expect(isAiBudget(refused("social.errors.ai-budget"))).toBe(true);
    expect(isAiBudget(new Error("x"))).toBe(false);
    expect(isCallNotFound(refused("calls.errors.not-found"))).toBe(true);
  });
});
