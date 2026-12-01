import { describe, expect, test } from "bun:test";
import {
  AUDITED_MUTATIONS,
  MAX_PURGE_DAYS,
  MIN_PURGE_DAYS,
  PURGE_DAYS,
} from "./admin.rules";

describe("admin rules", () => {
  test("the purge delay starts at 30 days inside its bounds", () => {
    expect(PURGE_DAYS).toBe(30);
    expect(MIN_PURGE_DAYS).toBeLessThanOrEqual(PURGE_DAYS);
    expect(MAX_PURGE_DAYS).toBeGreaterThanOrEqual(PURGE_DAYS);
  });

  test("every audited mutation names one kind of target", () => {
    for (const target of Object.values(AUDITED_MUTATIONS)) {
      expect(Object.keys(target)).toHaveLength(1);
    }
  });
});
