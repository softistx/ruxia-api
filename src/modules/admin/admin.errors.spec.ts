import { describe, expect, test } from "bun:test";
import { codes, invalidCursor } from "./admin.errors";

describe("admin errors", () => {
  test("a foreign cursor is a 400", () => {
    const error = invalidCursor();
    expect(error.extensions["code"]).toBe("admin.errors.invalid-cursor");
    expect(error.extensions["http"]).toEqual({ status: 400 });
  });

  test("declares its one code", () => {
    expect([...codes]).toEqual(["admin.errors.invalid-cursor"]);
  });
});
