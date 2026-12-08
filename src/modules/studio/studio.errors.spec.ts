import { describe, expect, test } from "bun:test";
import { Throttled } from "../../limits/ports";
import {
  codes,
  generationFailed,
  limitedGeneration,
  minorContent,
  notFound,
  tooManyDrafts,
  unavailable,
  versionConflict,
} from "./studio.errors";

describe("studio errors", () => {
  test("each refusal has its code and status", () => {
    const rows = [
      [notFound(), "studio.errors.not-found", 404],
      [versionConflict(), "studio.errors.version-conflict", 409],
      [minorContent(), "studio.errors.minor-content", 422],
      [tooManyDrafts(90), "studio.errors.too-many-drafts", 429],
      [unavailable(), "studio.errors.unavailable", 503],
      [generationFailed(), "studio.errors.generation-failed", 502],
    ] as const;
    for (const [error, code, status] of rows) {
      expect(error.extensions["code"]).toBe(code);
      expect(error.extensions["http"]).toEqual({ status });
    }
  });

  test("a throttled generation is too-many-drafts with the wait", async () => {
    const refused = await limitedGeneration(async () => {
      throw new Throttled("drafts", 90);
    }).catch((error: unknown) => error);
    expect(refused).toMatchObject({
      extensions: { code: "studio.errors.too-many-drafts", minutes: 2 },
    });
  });

  test("another failure passes through", async () => {
    await expect(
      limitedGeneration(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });

  test("declares its codes", () => {
    expect([...codes]).toEqual([
      "studio.errors.not-found",
      "studio.errors.version-conflict",
      "studio.errors.minor-content",
      "studio.errors.too-many-drafts",
      "studio.errors.unavailable",
      "studio.errors.generation-failed",
    ]);
  });
});
