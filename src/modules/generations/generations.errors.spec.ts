import { describe, expect, test } from "bun:test";
import {
  codes,
  invalidCursor,
  matureIntoPlainPersona,
  notFound,
  templateNotFound,
  templatesFull,
  versionNotFound,
  versionsFull,
} from "./generations.errors";

describe("generations errors", () => {
  test("each refusal has its code and status", () => {
    const refusals = [
      [notFound(), "not-found", 404],
      [invalidCursor(), "invalid-cursor", 400],
      [versionNotFound(), "version-not-found", 404],
      [versionsFull(), "versions-full", 409],
      [templateNotFound(), "template-not-found", 404],
      [templatesFull(), "templates-full", 409],
      [matureIntoPlainPersona(), "mature-into-plain-persona", 422],
    ] as const;
    for (const [error, slug, status] of refusals) {
      expect(error.extensions["code"]).toBe(`generations.errors.${slug}`);
      expect(error.extensions["http"]).toEqual({ status });
    }
  });

  test("a refused version names its field", () => {
    expect(versionNotFound().extensions["field"]).toBe("versionIndex");
  });

  test("the inventory names all seven", () => {
    expect(codes).toHaveLength(7);
  });
});
