import { describe, expect, test } from "bun:test";
import {
  bioIssues,
  daysLeft,
  handleCanChange,
  handleFromName,
  handleIssues,
  linkExpiry,
  normalizeHandle,
  pairKey,
  variantOf,
} from "./social.rules";

describe("handles", () => {
  test("normalises case, spaces and a leading @", () => {
    expect(normalizeHandle("  @Ada_99 ")).toBe("ada_99");
  });

  test("refuses a short, a long and a malformed pseudo, on the field", () => {
    expect(handleIssues("ab")).toEqual([
      {
        path: "handle",
        code: "validation.errors.too-short",
        params: { min: 3 },
      },
    ]);
    expect(handleIssues("a".repeat(21))[0]).toMatchObject({
      code: "validation.errors.too-long",
    });
    expect(handleIssues("ada-lovelace")[0]).toMatchObject({
      code: "validation.errors.invalid",
    });
    expect(handleIssues("ada_99")).toEqual([]);
  });

  test("makes a pseudo from a name, accents and spaces dropped", () => {
    expect(handleFromName("Élise Dupont")).toBe("elise_dupont");
    expect(handleFromName("!!").length).toBeGreaterThanOrEqual(3);
  });

  test("numbers the variants of a pseudo within the limit", () => {
    expect(variantOf("ada", 1)).toBe("ada");
    expect(variantOf("ada", 2)).toBe("ada2");
    expect(variantOf("a".repeat(20), 12)).toHaveLength(20);
  });
});

describe("bio", () => {
  test("allows 160 characters, no more", () => {
    expect(bioIssues("x".repeat(160))).toEqual([]);
    expect(bioIssues("x".repeat(161))[0]).toMatchObject({ path: "bio" });
  });
});

describe("pairs, cooldown and links", () => {
  test("a friendship key does not depend on the order", () => {
    expect(pairKey("b", "a")).toBe(pairKey("a", "b"));
  });

  test("a pseudo changes again after 30 days", () => {
    const changed = new Date("2026-12-01T00:00:00Z");
    expect(handleCanChange(null, changed)).toBe(true);
    expect(handleCanChange(changed, new Date("2026-12-20T00:00:00Z"))).toBe(
      false,
    );
    expect(handleCanChange(changed, new Date("2027-01-01T00:00:00Z"))).toBe(
      true,
    );
  });

  test("counts the days left, rounded up", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(daysLeft(new Date("2026-12-04T06:00:00Z"), now)).toBe(4);
  });

  test("a link lasts 7 days", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(linkExpiry(now).getTime() - now.getTime()).toBe(7 * 86_400_000);
  });
});
