import { describe, expect, test } from "bun:test";
import {
  profileBlock,
  studioSystemPrompt,
  studioUserMessage,
} from "./generations.prompt";
import { TRANSLATION_MARK } from "./generations.rules";

const persona = {
  name: "Mira",
  tagline: "A baker",
  age: 30,
  description: "Kind and funny.",
  scenario: "A bakery at dawn.",
  greeting: "Hello!",
};

describe("profileBlock", () => {
  test("names every filled field", () => {
    const block = profileBlock(persona);
    expect(block).toContain("Name: Mira");
    expect(block).toContain("Tagline: A baker");
    expect(block).toContain("Age: 30");
    expect(block).toContain("Greeting: Hello!");
  });

  test("leaves out the empty ones", () => {
    const block = profileBlock({
      ...persona,
      tagline: "",
      age: null,
      greeting: null,
    });
    expect(block).not.toContain("Tagline");
    expect(block).not.toContain("Age");
    expect(block).not.toContain("Greeting");
  });
});

describe("studioSystemPrompt", () => {
  const base = {
    locale: "fr" as const,
    kind: "text" as const,
    mature: false,
    creativity: "balanced" as const,
  };

  test("a text is written in the member's language", () => {
    const prompt = studioSystemPrompt(base);
    expect(prompt).toContain("French");
    expect(prompt).not.toContain(TRANSLATION_MARK);
    expect(prompt).toContain("no explicit sexual content");
  });

  test("an image prompt is English with a translation after the mark", () => {
    const prompt = studioSystemPrompt({ ...base, kind: "image-prompt" });
    expect(prompt).toContain("in English");
    expect(prompt).toContain(TRANSLATION_MARK);
    expect(prompt).toContain("translation of the prompt in French");
  });

  test("a mature brief allows adult themes, and the floor stays", () => {
    const prompt = studioSystemPrompt({ ...base, mature: true });
    expect(prompt).toContain("adult themes are allowed");
    expect(prompt).toContain("involving a minor is forbidden");
  });

  test("the persona's profile is added when there is one", () => {
    expect(studioSystemPrompt({ ...base, persona })).toContain("Name: Mira");
    expect(studioSystemPrompt(base)).not.toContain("Name: Mira");
  });
});

describe("studioUserMessage", () => {
  test("the request alone is sent as it is", () => {
    expect(studioUserMessage({ request: " A bio " })).toBe("A bio");
  });

  test("a refinement carries the request, the text and the change", () => {
    const message = studioUserMessage({
      request: "A bio",
      base: "Old text",
      instruction: " shorter ",
    });
    expect(message).toContain("The request:\nA bio");
    expect(message).toContain("The current text:\nOld text");
    expect(message).toContain("What to change:\nshorter");
  });
});
