import { describe, expect, test } from "bun:test";
import {
  createIssues,
  fill,
  renderIssues,
  updateIssues,
  variablesOf,
} from "./templates.rules";

describe("variablesOf", () => {
  test("lists the distinct names in order of first appearance", () => {
    expect(variablesOf("Hi {first}, {topic} for {first} and {a-b_1}")).toEqual([
      "first",
      "topic",
      "a-b_1",
    ]);
  });

  test("other braces are plain text", () => {
    expect(variablesOf('{} { x } {1a} {a b} {{c}} json {"k": 1}')).toEqual([
      "c",
    ]);
    expect(variablesOf("no variable")).toEqual([]);
    expect(variablesOf(`{${"x".repeat(41)}}`)).toEqual([]);
  });
});

describe("fill", () => {
  test("replaces every occurrence in one pass", () => {
    const values = new Map([
      ["a", "{b}"],
      ["b", "B"],
    ]);
    expect(fill("{a} {b} {a} {c}", values)).toBe("{b} B {b} {c}");
  });

  test("a dollar sign in a value is kept as written", () => {
    expect(fill("Pay {x}", new Map([["x", "$& $1"]]))).toBe("Pay $& $1");
  });
});

describe("renderIssues", () => {
  test("a missing value is required on values.<name>", () => {
    expect(renderIssues(["a", "b"], [{ name: "a", value: "" }])).toEqual([
      { path: "values.b", code: "validation.errors.required" },
    ]);
  });

  test("a name given twice is invalid, an unknown name is ignored", () => {
    expect(
      renderIssues(
        ["a"],
        [
          { name: "a", value: "1" },
          { name: "a", value: "2" },
          { name: "zzz", value: "3" },
        ],
      ),
    ).toEqual([{ path: "values.1.name", code: "validation.errors.invalid" }]);
  });
});

describe("input issues", () => {
  test("a blank name or body is required, a null one cannot clear", () => {
    expect(createIssues({ name: " ", body: "x" })).toEqual([
      { path: "name", code: "validation.errors.required" },
    ]);
    expect(updateIssues({ body: "  ", name: null })).toEqual([
      { path: "name", code: "validation.errors.required" },
      { path: "body", code: "validation.errors.required" },
    ]);
  });
});
