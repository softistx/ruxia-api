import { describe, expect, test } from "bun:test";
import {
  assistantIssues,
  createIssues,
  newItemsIssues,
  nicknameIssues,
  nicknameOf,
  reorderIssues,
  updateIssues,
} from "./personas.rules";

const key = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("personas rules", () => {
  test("a name of blanks and a key that is not a UUID are refused on their path", () => {
    expect(
      createIssues({ name: "   ", defaultModelId: "m", avatarKey: "x" }),
    ).toEqual([
      { path: "name", code: "validation.errors.required" },
      { path: "avatarKey", code: "validation.errors.invalid" },
    ]);
    expect(
      createIssues({ name: "Ada", defaultModelId: "m", avatarKey: key }),
    ).toEqual([]);
  });

  test("a cover and a background key that are not media keys are refused on their path", () => {
    expect(updateIssues({ coverKey: "x", chatBackgroundKey: key })).toEqual([
      { path: "coverKey", code: "validation.errors.invalid" },
    ]);
  });

  test("new gallery pictures: a media key, not stored nor repeated, one-line caption", () => {
    expect(
      newItemsIssues(
        [
          { key },
          { key },
          { key: "x" },
          { key: "0f8fad5b-d9cb-469f-a165-70867728950f", caption: "a\nb" },
          { key: "0f8fad5b-d9cb-469f-a165-70867728950a" },
        ],
        [{ key: "0f8fad5b-d9cb-469f-a165-70867728950a" }],
      ),
    ).toEqual([
      { path: "items.1.key", code: "validation.errors.invalid" },
      { path: "items.2.key", code: "validation.errors.invalid" },
      { path: "items.3.caption", code: "validation.errors.invalid" },
      { path: "items.4.key", code: "validation.errors.invalid" },
    ]);
  });

  test("a reorder names exactly the stored pictures once each", () => {
    const stored = [{ id: "a" }, { id: "b" }];
    expect(reorderIssues(["b", "a"], stored)).toEqual([]);
    expect(reorderIssues(["a", "a", "z"], stored)).toEqual([
      { path: "ids.1", code: "validation.errors.invalid" },
      { path: "ids.2", code: "validation.errors.invalid" },
    ]);
    expect(reorderIssues(["a"], stored)).toEqual([
      { path: "ids", code: "validation.errors.invalid" },
    ]);
  });

  test("an update refuses a null on the type, the flag and the lists, not on the profile", () => {
    expect(
      updateIssues({
        type: null,
        mature: null,
        description: null,
        scenario: null,
        age: null,
        greeting: null,
        coverKey: null,
      }).map((issue) => issue.path),
    ).toEqual(["description", "scenario", "type", "mature"]);
  });

  test("an update refuses a null on what cannot be cleared, not on the avatar or voice", () => {
    expect(
      updateIssues({
        name: null,
        tagline: null,
        defaultModelId: null,
        tools: null,
        projectIds: null,
        visibility: null,
        avatarKey: null,
        voiceId: null,
      }).map((issue) => issue.path),
    ).toEqual([
      "name",
      "tagline",
      "defaultModelId",
      "tools",
      "projectIds",
      "visibility",
    ]);
    expect(updateIssues({ avatarKey: null, voiceId: null })).toEqual([]);
  });

  test("a tagline is one line: a line break is refused on its path", () => {
    expect(updateIssues({ tagline: "one\ntwo" })).toEqual([
      { path: "tagline", code: "validation.errors.invalid" },
    ]);
    expect(createIssues({ name: "Ada", defaultModelId: "m" })).toEqual([]);
    expect(updateIssues({ tagline: "  a line  " })).toEqual([]);
  });
});

describe("nicknames", () => {
  test("a nickname is one line of at most 60 characters; blank reads as none", () => {
    expect(nicknameIssues("Sam")).toEqual([]);
    expect(nicknameIssues(null)).toEqual([]);
    expect(nicknameIssues("a\nb")).toEqual([
      { path: "nickname", code: "validation.errors.invalid" },
    ]);
    expect(nicknameIssues("x".repeat(61))).toEqual([
      {
        path: "nickname",
        code: "validation.errors.too-long",
        params: { max: 60 },
      },
    ]);
    expect(nicknameOf("  Sam ")).toBe("Sam");
    expect(nicknameOf("   ")).toBeNull();
    expect(nicknameOf(undefined)).toBeNull();
  });
});

describe("assistant rules", () => {
  test("an assistant is never adult, has no age and no evolving relationship", () => {
    expect(
      assistantIssues({
        type: "assistant",
        mature: true,
        age: 30,
        relationshipEvolves: true,
      }),
    ).toEqual([
      { path: "mature", code: "personas.errors.assistant-not-adult" },
      { path: "age", code: "personas.errors.assistant-no-age" },
      {
        path: "relationshipEvolves",
        code: "personas.errors.assistant-no-relationship",
      },
    ]);
    expect(
      assistantIssues({
        type: "assistant",
        mature: false,
        age: null,
        relationshipEvolves: false,
      }),
    ).toEqual([]);
  });

  test("a companion keeps its fields", () => {
    expect(
      assistantIssues({
        type: "companion",
        mature: true,
        age: 30,
        relationshipEvolves: true,
      }),
    ).toEqual([]);
  });
});
