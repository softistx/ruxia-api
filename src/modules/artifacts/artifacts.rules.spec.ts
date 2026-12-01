import { describe, expect, test } from "bun:test";
import {
  contentIssues,
  MAX_CONTENT,
  MAX_TITLE,
  titleIssues,
} from "./artifacts.rules";

describe("contentIssues", () => {
  test("accepts a content up to the limit", () => {
    expect(contentIssues("<p>hi</p>")).toEqual([]);
    expect(contentIssues("x".repeat(MAX_CONTENT))).toEqual([]);
  });

  test("refuses a blank content and a longer one, on the field content", () => {
    expect(contentIssues("  \n")).toEqual([
      { path: "content", code: "validation.errors.required" },
    ]);
    expect(contentIssues("x".repeat(MAX_CONTENT + 1))).toEqual([
      {
        path: "content",
        code: "validation.errors.too-long",
        params: { max: MAX_CONTENT },
      },
    ]);
  });
});

describe("titleIssues", () => {
  test("accepts a title up to the limit once trimmed", () => {
    expect(titleIssues(`  ${"t".repeat(MAX_TITLE)} `)).toEqual([]);
  });

  test("refuses a blank title and a longer one, on the field title", () => {
    expect(titleIssues(" ")).toEqual([
      { path: "title", code: "validation.errors.required" },
    ]);
    expect(titleIssues("t".repeat(MAX_TITLE + 1))).toEqual([
      {
        path: "title",
        code: "validation.errors.too-long",
        params: { max: MAX_TITLE },
      },
    ]);
  });
});
