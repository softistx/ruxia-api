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
  taglineOf,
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
    expect(featured.filter.$or).toHaveLength(3);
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
  greeting: null,
  scenario: "",
  description: "  Be brief.  ",
};

describe("promptOf", () => {
  test("a persona with only a description is that description", () => {
    expect(promptOf(profile)).toBe("Be brief.");
    expect(promptOf({ ...profile, description: "" })).toBe("");
  });

  test("compiles identity, description, greeting, then the scenario as its own section", () => {
    expect(
      promptOf({
        ...profile,
        age: 28,
        description: "A sailor, kind and witty.",
        greeting: "Ahoy!",
        scenario: "  A rainy harbour at dusk.  ",
      }),
    ).toBe(
      [
        "You are Lea.",
        "Age: 28",
        "A sailor, kind and witty.",
        "You open a conversation with this greeting: Ahoy!",
        "Scenario:",
        "A rainy harbour at dusk.",
      ].join("\n"),
    );
  });

  test("leaves out what is not set", () => {
    expect(promptOf({ ...profile, scenario: "A quay." })).toBe(
      "You are Lea.\nBe brief.\nScenario:\nA quay.",
    );
    expect(promptOf({ ...profile, age: 30, description: "" })).toBe(
      "You are Lea.\nAge: 30",
    );
  });

  test("macros stay plain text", () => {
    expect(
      promptOf({ ...profile, description: "{{char}} meets {{user}}." }),
    ).toBe("{{char}} meets {{user}}.");
  });
});

describe("taglineOf", () => {
  test("its own tagline wins, trimmed", () => {
    expect(taglineOf("  Own line ", "Something else. More.")).toBe("Own line");
  });

  test("without one, the first sentence of the description", () => {
    expect(taglineOf("", "A calm guide. She loves maps.")).toBe(
      "A calm guide.",
    );
    expect(taglineOf("  ", "Wow! Really?")).toBe("Wow!");
    expect(taglineOf("", "First line\nSecond line.")).toBe("First line");
    expect(taglineOf("", "Version 1.5 is nice")).toBe("Version 1.5 is nice");
    expect(taglineOf("", "")).toBe("");
  });

  test("a long line is cut at 120 characters with an ellipsis", () => {
    const cut = taglineOf("", "w".repeat(300));
    expect(cut).toHaveLength(120);
    expect(cut.endsWith("…")).toBe(true);
    expect(taglineOf("w".repeat(120), "")).toHaveLength(120);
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
      updatePatch(persona, {
        description: "  Kind.  ",
        scenario: " A quay. ",
        age: null,
      }),
    ).toEqual({ description: "Kind.", scenario: "A quay.", age: null });
  });
});
