import { describe, expect, test } from "bun:test";
import {
  codes,
  disabled,
  notFound,
  offline,
  promptNoteTooLong,
  samplerOutOfRange,
  samplersOllamaOnly,
  unfilteredClaude,
} from "./models.errors";

const model = { _id: "ollama:qwen3:14b", label: "Qwen3 14B" };

describe("models errors", () => {
  test("not-found is a 404 with its code", () => {
    const error = notFound();
    expect(error.extensions["code"]).toBe("models.errors.not-found");
    expect(error.extensions["http"]).toEqual({ status: 404 });
  });

  test("disabled is a 409 naming the model", () => {
    const error = disabled(model);
    expect(error.extensions["code"]).toBe("models.errors.disabled");
    expect(error.extensions["http"]).toEqual({ status: 409 });
    expect(error.extensions["params"]).toEqual({
      modelId: "ollama:qwen3:14b",
      label: "Qwen3 14B",
    });
    expect(error.message).toContain("Qwen3 14B");
  });

  test("offline is a 409 naming the model", () => {
    const error = offline(model);
    expect(error.extensions["code"]).toBe("models.errors.offline");
    expect(error.extensions["http"]).toEqual({ status: 409 });
    expect(error.extensions["params"]).toEqual({
      modelId: "ollama:qwen3:14b",
      label: "Qwen3 14B",
    });
  });

  test("sampler errors name the field and its bounds, or the model", () => {
    const range = samplerOutOfRange("temperature", { min: 0, max: 2 });
    expect(range.extensions["code"]).toBe("models.errors.sampler-out-of-range");
    expect(range.extensions["http"]).toEqual({ status: 422 });
    expect(range.extensions["params"]).toEqual({
      field: "temperature",
      min: 0,
      max: 2,
    });
    expect(samplersOllamaOnly(model).extensions["code"]).toBe(
      "models.errors.samplers-ollama-only",
    );
  });

  test("a Claude model cannot be unfiltered, a note has a limit", () => {
    expect(unfilteredClaude(model).extensions["code"]).toBe(
      "models.errors.unfiltered-claude",
    );
    expect(promptNoteTooLong(1000).extensions["params"]).toEqual({ max: 1000 });
  });

  test("the inventory names all of them", () => {
    expect([...codes]).toEqual([
      "models.errors.not-found",
      "models.errors.disabled",
      "models.errors.offline",
      "models.errors.sampler-out-of-range",
      "models.errors.samplers-ollama-only",
      "models.errors.unfiltered-claude",
      "models.errors.prompt-note-too-long",
    ]);
  });
});
