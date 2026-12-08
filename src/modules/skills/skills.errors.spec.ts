import { describe, expect, test } from "bun:test";
import {
  codes,
  minorContent,
  notFound,
  notOwner,
  versionConflict,
} from "./skills.errors";

describe("skills errors", () => {
  test("each refusal has its code and status", () => {
    const rows = [
      [notFound(), "skills.errors.not-found", 404],
      [notOwner(), "skills.errors.not-owner", 403],
      [versionConflict(), "skills.errors.version-conflict", 409],
      [minorContent(), "skills.errors.minor-content", 422],
    ] as const;
    for (const [error, code, status] of rows) {
      expect(error.extensions["code"]).toBe(code);
      expect(error.extensions["http"]).toEqual({ status });
    }
  });

  test("declares its codes", () => {
    expect([...codes]).toEqual([
      "skills.errors.not-found",
      "skills.errors.not-owner",
      "skills.errors.version-conflict",
      "skills.errors.minor-content",
    ]);
  });
});
