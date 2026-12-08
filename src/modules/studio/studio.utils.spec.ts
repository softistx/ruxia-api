import { describe, expect, test } from "bun:test";
import {
  editedFields,
  keptFields,
  mergedFields,
  shownFields,
  shownKind,
  storedKind,
} from "./studio.utils";

describe("studio utils", () => {
  test("kinds map both ways", () => {
    expect(storedKind("ASSISTANT")).toBe("assistant");
    expect(storedKind("TEMPLATE")).toBe("template");
    expect(shownKind("skill")).toBe("SKILL");
  });

  test("edits keep what was given, null included", () => {
    expect(editedFields({ name: "a", body: null })).toEqual({
      name: "a",
      body: null,
    });
  });

  test("a merge trims, and drops a cleared text", () => {
    expect(
      mergedFields(
        { name: "a", greeting: "hi" },
        { name: " b ", greeting: null },
      ),
    ).toEqual({ name: "b" });
  });

  test("a kind keeps only its own fields", () => {
    expect(
      keptFields("template", { name: "n", body: "b", tagline: "t" }),
    ).toEqual({ name: "n", body: "b" });
  });

  test("the shown fields are null when empty", () => {
    expect(shownFields({ name: "n", body: "" })).toMatchObject({
      name: "n",
      body: null,
      tagline: null,
    });
  });
});
