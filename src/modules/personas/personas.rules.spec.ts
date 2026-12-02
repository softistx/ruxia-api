import { describe, expect, test } from "bun:test";
import { createIssues, updateIssues } from "./personas.rules";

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

  test("a cover, a background and a gallery key that are not media keys are refused on their path", () => {
    expect(
      updateIssues({
        coverKey: "x",
        chatBackgroundKey: key,
        gallery: [{ key }, { key: "y" }],
      }),
    ).toEqual([
      { path: "coverKey", code: "validation.errors.invalid" },
      { path: "gallery.1.key", code: "validation.errors.invalid" },
    ]);
  });

  test("an update refuses a null on the type, the flag and the lists, not on the profile", () => {
    expect(
      updateIssues({
        type: null,
        mature: null,
        description: null,
        scenario: null,
        gallery: null,
        age: null,
        greeting: null,
        coverKey: null,
      }).map((issue) => issue.path),
    ).toEqual(["description", "scenario", "type", "mature", "gallery"]);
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
