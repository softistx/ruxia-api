import { describe, expect, test } from "bun:test";
import { familyOf, pickVoice, type Voice } from "./voice.rules";

const voice = (id: string, language: string): Voice => ({
  id,
  language,
  locale: `${language}_XX`,
  quality: null,
});

describe("familyOf", () => {
  test("reads the language family of any spelling", () => {
    expect(familyOf("fr")).toBe("fr");
    expect(familyOf("fr_FR")).toBe("fr");
    expect(familyOf("fr-CA")).toBe("fr");
    expect(familyOf(" EN ")).toBe("en");
    expect(familyOf("")).toBe("");
  });
});

describe("pickVoice", () => {
  const voices = [
    voice("en-a", "en"),
    voice("fr-a", "fr"),
    voice("fr-b", "fr"),
  ];

  test("takes the persona's voice when it is installed", () => {
    expect(pickVoice(voices, "fr-b", "en")?.id).toBe("fr-b");
  });

  test("falls back to the first voice of the language", () => {
    expect(pickVoice(voices, "gone", "fr_CA")?.id).toBe("fr-a");
    expect(pickVoice(voices, null, "en")?.id).toBe("en-a");
  });

  test("falls back to the first voice, undefined when none is installed", () => {
    expect(pickVoice(voices, null, "de")?.id).toBe("en-a");
    expect(pickVoice([], null, "fr")).toBeUndefined();
  });
});
