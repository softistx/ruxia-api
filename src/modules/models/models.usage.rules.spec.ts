import { describe, expect, it } from "bun:test";
import { matchesUsage, usageAllows, usageOf } from "./models.usage.rules";

describe("usageOf", () => {
  it("reads an absent usage as both", () => {
    expect(usageOf({})).toBe("both");
    expect(usageOf(null)).toBe("both");
    expect(usageOf({ usage: "assistant" })).toBe("assistant");
  });
});

describe("usageAllows", () => {
  it("lets both serve either type and the others only their own", () => {
    expect(usageAllows("both", "companion")).toBe(true);
    expect(usageAllows("both", "assistant")).toBe(true);
    expect(usageAllows("companion", "companion")).toBe(true);
    expect(usageAllows("companion", "assistant")).toBe(false);
    expect(usageAllows("assistant", "assistant")).toBe(true);
    expect(usageAllows("assistant", "companion")).toBe(false);
  });
});

describe("matchesUsage", () => {
  it("keeps everything without an argument", () => {
    expect(matchesUsage({ usage: "assistant" }, undefined)).toBe(true);
    expect(matchesUsage({}, null)).toBe(true);
  });
  it("keeps the matching and the both ones", () => {
    expect(matchesUsage({ usage: "companion" }, "companion")).toBe(true);
    expect(matchesUsage({}, "assistant")).toBe(true);
    expect(matchesUsage({ usage: "assistant" }, "companion")).toBe(false);
  });
});
