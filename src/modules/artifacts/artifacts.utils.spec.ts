import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { artifactRefOf, isConversationMissing, refOf } from "./artifacts.utils";

const output = {
  artifactId: "a1",
  version: 2,
  kind: "html" as const,
  title: "Page",
};
const result = (over: Record<string, unknown> = {}) => ({
  type: "tool-result",
  name: "update_artifact",
  isError: false,
  output,
  ...over,
});

describe("artifactRefOf", () => {
  test("reads the reference of a successful artifact tool result", () => {
    expect(artifactRefOf(result())).toEqual(output);
    expect(artifactRefOf(result({ name: "create_artifact" }))).toEqual(output);
  });

  test("reads nothing from another tool, an error, or a malformed output", () => {
    expect(artifactRefOf(result({ name: "search_project" }))).toBeNull();
    expect(artifactRefOf(result({ isError: true }))).toBeNull();
    expect(artifactRefOf(result({ output: null }))).toBeNull();
    expect(artifactRefOf(result({ output: { ...output, kind: "exe" } }))).toBe(
      null,
    );
    expect(artifactRefOf(result({ output: { artifactId: "a1" } }))).toBeNull();
    expect(artifactRefOf({ type: "text" })).toBeNull();
  });
});

describe("refOf", () => {
  test("names the artifact and the version, never the content", () => {
    const _id = new ObjectId();
    expect(refOf({ _id, kind: "svg", title: "Logo" }, 3)).toEqual({
      artifactId: String(_id),
      version: 3,
      kind: "svg",
      title: "Logo",
    });
  });
});

describe("isConversationMissing", () => {
  test("is true for the conversations' not-found code only", () => {
    expect(
      isConversationMissing({
        extensions: { code: "conversations.errors.not-found" },
      }),
    ).toBe(true);
    expect(
      isConversationMissing({ extensions: { code: "memory.errors.full" } }),
    ).toBe(false);
    expect(isConversationMissing(new Error("x"))).toBe(false);
  });
});
