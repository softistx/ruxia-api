import { describe, expect, test } from "bun:test";
import { isUnfiltered } from "./models.unfiltered.rules";

describe("isUnfiltered", () => {
  test("an Ollama model is unfiltered only when marked", () => {
    expect(isUnfiltered({ provider: "ollama", unfiltered: true })).toBe(true);
    expect(isUnfiltered({ provider: "ollama" })).toBe(false);
    expect(isUnfiltered(null)).toBe(false);
  });

  test("a Claude model never is, whatever is stored", () => {
    expect(isUnfiltered({ provider: "anthropic", unfiltered: true })).toBe(
      false,
    );
  });
});
