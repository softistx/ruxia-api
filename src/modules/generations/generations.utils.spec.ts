import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import {
  applyFieldOf,
  creativityOf,
  listFilter,
  noUsage,
  shownCreativity,
  shownKind,
  storedKind,
  templateView,
} from "./generations.utils";
import type { GenerationTemplateDocument } from "./models";

describe("kinds and creativities", () => {
  test("the schema's enums and the stored ones map both ways", () => {
    expect(shownKind("image-prompt")).toBe("IMAGE_PROMPT");
    expect(shownKind("text")).toBe("TEXT");
    expect(storedKind("IMAGE_PROMPT")).toBe("image-prompt");
    expect(storedKind("TEXT")).toBe("text");
    expect(storedKind(null)).toBeUndefined();
    expect(creativityOf("FAITHFUL")).toBe("faithful");
    expect(creativityOf("CREATIVE")).toBe("creative");
    expect(creativityOf("BALANCED")).toBe("balanced");
    expect(creativityOf(undefined)).toBe("balanced");
    expect(shownCreativity("faithful")).toBe("FAITHFUL");
    expect(shownCreativity("creative")).toBe("CREATIVE");
    expect(shownCreativity("balanced")).toBe("BALANCED");
  });

  test("an apply field is the enum in lower case", () => {
    expect(applyFieldOf("TAGLINE")).toBe("tagline");
  });
});

describe("listFilter", () => {
  test("is the owner's alone without a search", () => {
    expect(listFilter("me", undefined)).toEqual({ ownerId: "me" });
    expect(listFilter("me", "  ")).toEqual({ ownerId: "me" });
  });

  test("searches the title and the request, escaping the text", () => {
    const filter = listFilter("me", "a.b") as {
      $or: { title?: { $regex: string }; request?: { $regex: string } }[];
    };
    expect(filter.$or).toHaveLength(2);
    expect(filter.$or[0]?.title?.$regex).toBe("a\\.b");
  });
});

describe("templateView", () => {
  const template = (ownerId: string | null): GenerationTemplateDocument =>
    ({
      _id: new ObjectId(),
      ownerId,
      slug: null,
      kind: "image-prompt",
      labels: { fr: "Photo", en: "Photo EN" },
      prompts: { fr: "Un prompt", en: "A prompt" },
      createdAt: new Date(0),
    }) as GenerationTemplateDocument;

  test("reads the label and the text in the member's language", () => {
    expect(templateView(template(null), "en")).toMatchObject({
      kind: "IMAGE_PROMPT",
      label: "Photo EN",
      prompt: "A prompt",
      provided: true,
    });
    expect(templateView(template("me"), "fr")).toMatchObject({
      label: "Photo",
      provided: false,
    });
  });
});

describe("noUsage", () => {
  test("is all zeros", () => {
    expect(Object.values(noUsage()).every((n) => n === 0)).toBe(true);
  });
});
