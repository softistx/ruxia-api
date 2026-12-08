import { describe, expect, test } from "bun:test";
import {
  answerSchema,
  fieldIssues,
  fieldNames,
  missingFields,
} from "./studio.rules";

describe("studio rules", () => {
  test("each kind has its own fields", () => {
    expect(fieldNames("template")).toEqual(["name", "body"]);
    expect(fieldNames("skill")).toEqual([
      "name",
      "description",
      "instructions",
    ]);
    expect(fieldNames("assistant")).toContain("greeting");
  });

  test("the answer is trimmed and cut to the caps; an optional field may be missing", () => {
    const parsed = answerSchema("assistant").parse({
      name: `  ${"n".repeat(100)} `,
      description: "d",
      tagline: null,
    });
    expect(parsed).toMatchObject({ name: "n".repeat(80), tagline: "" });
    expect(parsed["greeting"]).toBe("");
  });

  test("a blank required field is no answer", () => {
    expect(
      answerSchema("template").safeParse({ name: "x", body: "  " }).success,
    ).toBe(false);
  });

  test("edits: unknown, too long and blanked required fields are refused on their path", () => {
    expect(
      fieldIssues("template", {
        name: "",
        body: "x".repeat(8001),
        tagline: "x",
        ok: undefined,
      }),
    ).toEqual([
      { path: "fields.name", code: "validation.errors.required" },
      { path: "fields.body", code: "validation.errors.invalid" },
      { path: "fields.tagline", code: "validation.errors.invalid" },
    ]);
  });

  test("clearing an optional field is allowed", () => {
    expect(fieldIssues("assistant", { greeting: null, scenario: "" })).toEqual(
      [],
    );
  });

  test("a save lacks the required fields left blank", () => {
    expect(missingFields("skill", { name: "n", description: " " })).toEqual([
      { path: "fields.description", code: "validation.errors.required" },
      { path: "fields.instructions", code: "validation.errors.required" },
    ]);
    expect(missingFields("template", { name: "n", body: "b" })).toEqual([]);
  });

  test("a tagline is one line: the answer collapses breaks, an edit with one is invalid", () => {
    const parsed = answerSchema("assistant").parse({
      name: "n",
      description: "d",
      tagline: "one\ntwo",
    });
    expect(parsed["tagline"]).toBe("one two");
    expect(fieldIssues("assistant", { tagline: "a\nb" })).toEqual([
      { path: "fields.tagline", code: "validation.errors.invalid" },
    ]);
  });
});
