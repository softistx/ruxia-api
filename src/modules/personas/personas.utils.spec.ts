import { describe, expect, test } from "bun:test";
import {
  catalogueQuery,
  copyName,
  escapeRegex,
  given,
  isPersonaId,
  maturityAfter,
  mergedTools,
  ownedBy,
  promptOf,
  readableBy,
  shownVisibility,
  storedVisibility,
  uniqueIds,
  updatePatch,
} from "./personas.utils";

const tools = {
  webSearch: false,
  artifacts: true,
  memory: false,
  mcpServerIds: ["a"],
};

describe("personas utils", () => {
  test("given tells a value from null and undefined", () => {
    expect([given(0), given(""), given(null), given(undefined)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  test("an id is a persona id when it is an object id", () => {
    expect(isPersonaId("0123456789abcdef01234567")).toBe(true);
    expect(isPersonaId("nope")).toBe(false);
  });

  test("the owner reads and owns, the team reads", () => {
    const own = { ownerId: "a", visibility: "private" } as const;
    const shared = { ownerId: "a", visibility: "team" } as const;
    expect(readableBy(own, "a")).toBe(true);
    expect(readableBy(own, "b")).toBe(false);
    expect(readableBy(shared, "b")).toBe(true);
    expect(ownedBy(shared, "b")).toBe(false);
  });

  test("the visibility goes between the schema's names and the stored ones", () => {
    expect(storedVisibility("TEAM")).toBe("team");
    expect(storedVisibility("PRIVATE")).toBe("private");
    expect(shownVisibility("team")).toBe("TEAM");
    expect(shownVisibility("private")).toBe("PRIVATE");
  });

  test("a copy's name is marked in the language and fits 80 characters", () => {
    expect(copyName("Ada", "fr")).toBe("Ada (copie)");
    expect(copyName("Ada", "en")).toBe("Ada (copy)");
    expect(copyName("y".repeat(80), "en")).toHaveLength(80);
  });

  test("tools change only the fields given, and the list replaces", () => {
    expect(mergedTools(tools, undefined)).toBe(tools);
    expect(
      mergedTools(tools, { memory: true, mcpServerIds: ["b", "b"] }),
    ).toEqual({
      webSearch: false,
      artifacts: true,
      memory: true,
      mcpServerIds: ["b"],
    });
    expect(mergedTools(tools, { mcpServerIds: null }).mcpServerIds).toEqual([
      "a",
    ]);
    expect(uniqueIds(["x", "y", "x"])).toEqual(["x", "y"]);
  });

  test("a search is matched literally", () => {
    expect(escapeRegex("a.b*(c)")).toBe("a\\.b\\*\\(c\\)");
  });

  test("the catalogue query narrows and orders, one scope per list", () => {
    const all = catalogueQuery(undefined, true);
    expect(all).toMatchObject({
      filter: { visibility: "team" },
      orderBy: "name",
    });
    const featured = catalogueQuery(
      { featuredOnly: true, search: " Zed " },
      true,
    );
    expect(featured).toMatchObject({
      filter: { visibility: "team", featured: true },
      orderBy: "featuredRank",
    });
    expect(featured.filter.$or).toHaveLength(2);
    expect(all.filter).not.toHaveProperty("mature");
    expect(catalogueQuery(undefined, false).filter).toMatchObject({
      mature: { $ne: true },
    });
    expect(
      new Set([
        all.scope,
        featured.scope,
        catalogueQuery({ search: "q" }, true).scope,
      ]).size,
    ).toBe(3);
    expect(catalogueQuery({ search: "ZED" }, true).scope).toBe(
      catalogueQuery({ search: " zed" }, true).scope,
    );
  });

  test("an update patch holds what the input names; PRIVATE unfeatures", () => {
    const persona = {
      visibility: "team",
      tools,
    } as Parameters<typeof updatePatch>[0];
    expect(updatePatch(persona, { version: 3 })).toEqual({});
    expect(
      updatePatch(persona, { name: " N ", voiceId: null, avatarKey: null }),
    ).toEqual({ name: "N", voiceId: null, avatarKey: null });
    expect(updatePatch(persona, { visibility: "PRIVATE" })).toEqual({
      visibility: "private",
      featured: false,
      featuredRank: null,
    });
    const privatePersona = {
      ...persona,
      visibility: "private",
    } as typeof persona;
    expect(updatePatch(privatePersona, { visibility: "TEAM" })).toEqual({
      visibility: "team",
    });
  });
});

const profile = {
  name: "Lea",
  age: null,
  pronouns: null,
  role: null,
  traits: [],
  interests: [],
  story: null,
  speakingStyle: null,
  greeting: null,
  personality: "  Be brief.  ",
};

describe("promptOf", () => {
  test("a persona with no profile is its instructions alone", () => {
    expect(promptOf(profile)).toBe("Be brief.");
    expect(promptOf({ ...profile, personality: "" })).toBe("");
  });

  test("compiles the structured profile before the instructions", () => {
    expect(
      promptOf({
        ...profile,
        age: 28,
        pronouns: "she/her",
        role: "Sailor",
        traits: ["kind", "witty"],
        interests: ["boats"],
        story: "Grew up by the sea.",
        speakingStyle: "Short and warm.",
        greeting: "Ahoy!",
      }),
    ).toBe(
      [
        "You are Lea.",
        "Pronouns: she/her",
        "Age: 28",
        "Role: Sailor",
        "Traits: kind, witty",
        "Interests: boats",
        "Story: Grew up by the sea.",
        "Speaking style: Short and warm.",
        "You open a conversation with this greeting: Ahoy!",
        "Be brief.",
      ].join("\n"),
    );
  });

  test("leaves out what is not set", () => {
    expect(promptOf({ ...profile, traits: ["kind"], personality: "" })).toBe(
      "You are Lea.\nTraits: kind",
    );
  });
});

describe("maturityAfter and the profile patch", () => {
  const current = { mature: false, age: 30, defaultModelId: "a" };
  test("takes the input's value where it names one, else the stored one", () => {
    expect(maturityAfter(current, {})).toEqual({
      mature: false,
      age: 30,
      modelId: "a",
    });
    expect(
      maturityAfter(current, { mature: true, age: null, defaultModelId: "b" }),
    ).toEqual({ mature: true, age: null, modelId: "b" });
  });

  test("updatePatch writes only the profile fields named, blank text clearing", () => {
    const persona = { ...current, visibility: "private", tools } as never;
    expect(
      updatePatch(persona, { pronouns: "  ", traits: [" a ", "a"], age: null }),
    ).toEqual({ pronouns: null, traits: ["a"], age: null });
  });
});
