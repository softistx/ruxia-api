import { describe, expect, test } from "bun:test";
import {
  codes,
  minorContent,
  notFound,
  notOwner,
  versionConflict,
} from "./templates.errors";

describe("templates errors", () => {
  test("each refusal has its code and status", () => {
    const rows = [
      [notFound(), "templates.errors.not-found", 404],
      [notOwner(), "templates.errors.not-owner", 403],
      [versionConflict(), "templates.errors.version-conflict", 409],
      [minorContent(), "templates.errors.minor-content", 422],
    ] as const;
    for (const [error, code, status] of rows) {
      expect(error.extensions["code"]).toBe(code);
      expect(error.extensions["http"]).toEqual({ status });
    }
  });

  test("declares its codes", () => {
    expect([...codes]).toEqual([
      "templates.errors.not-found",
      "templates.errors.not-owner",
      "templates.errors.version-conflict",
      "templates.errors.minor-content",
    ]);
  });
});
