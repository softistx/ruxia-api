import { describe, expect, test } from "bun:test";
import {
  firstOutOfBounds,
  inBounds,
  ollamaOptionsOf,
  patchedSamplers,
  SAMPLER_DEFAULTS,
  samplersOf,
} from "./models.samplers.rules";

describe("samplersOf", () => {
  test("is the companion default when nothing is stored", () => {
    expect(samplersOf({})).toEqual({
      temperature: 0.9,
      topP: 0.95,
      minP: 0.05,
      repeatPenalty: 1.08,
      repeatLastN: 128,
      presencePenalty: 0.15,
      frequencyPenalty: 0.25,
    });
  });

  test("stored values win over the default, field by field", () => {
    expect(
      samplersOf({ samplers: { temperature: 0.4, repeatLastN: 0 } }),
    ).toEqual({ ...SAMPLER_DEFAULTS, temperature: 0.4, repeatLastN: 0 });
  });
});

describe("bounds", () => {
  test("accepts the edges and refuses beyond them", () => {
    expect(inBounds("temperature", 0)).toBe(true);
    expect(inBounds("temperature", 2)).toBe(true);
    expect(inBounds("temperature", 2.1)).toBe(false);
    expect(inBounds("topP", 1.01)).toBe(false);
    expect(inBounds("minP", -0.1)).toBe(false);
    expect(inBounds("repeatPenalty", 0.99)).toBe(false);
    expect(inBounds("repeatPenalty", 1.5)).toBe(true);
    expect(inBounds("presencePenalty", 1.1)).toBe(false);
    expect(inBounds("frequencyPenalty", 1)).toBe(true);
    expect(inBounds("temperature", Number.NaN)).toBe(false);
  });

  test("repeatLastN is an integer from 0 to 512", () => {
    expect(inBounds("repeatLastN", 512)).toBe(true);
    expect(inBounds("repeatLastN", 513)).toBe(false);
    expect(inBounds("repeatLastN", 12.5)).toBe(false);
  });

  test("firstOutOfBounds names the field, ignoring null and omitted ones", () => {
    expect(firstOutOfBounds({ temperature: 1, minP: null })).toBeUndefined();
    expect(firstOutOfBounds({ temperature: 1, topP: 3 })).toBe("topP");
  });
});

describe("patchedSamplers", () => {
  test("sets, keeps and resets (null) fields", () => {
    const stored = { temperature: 0.5, topP: 0.8 };
    expect(patchedSamplers(stored, { temperature: null, minP: 0.1 })).toEqual({
      topP: 0.8,
      minP: 0.1,
    });
    expect(patchedSamplers(undefined, {})).toEqual({});
  });
});

test("ollamaOptionsOf names Ollama's keys", () => {
  expect(ollamaOptionsOf(SAMPLER_DEFAULTS)).toEqual({
    top_p: 0.95,
    min_p: 0.05,
    repeat_penalty: 1.08,
    repeat_last_n: 128,
    presence_penalty: 0.15,
    frequency_penalty: 0.25,
  });
});
