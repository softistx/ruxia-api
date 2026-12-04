import { describe, expect, test } from "bun:test";
import { HEAT_BLOCKS } from "./personas.heat.rules";
import { expandMacros, promptOf, taglineOf } from "./personas.prompt";
import { ROLEPLAY_BLOCK } from "./personas.roleplay.rules";

const profile = {
  name: "Lea",
  age: null,
  greeting: null,
  scenario: "",
  description: "  Be brief.  ",
};

describe("promptOf", () => {
  test("a persona with only a description still opens with who it is", () => {
    expect(promptOf(profile)).toBe("You are Lea.\nBe brief.");
    expect(promptOf({ ...profile, description: "" })).toBe("You are Lea.");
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

  test("macros are replaced, the user defaulting to User", () => {
    expect(
      promptOf({ ...profile, description: "{{char}} meets {{user}}." }),
    ).toBe("You are Lea.\nLea meets User.");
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

describe("expandMacros", () => {
  const names = { char: "Lea", user: "Sam" };

  test("replaces char, persona and user, in any case, with inner spaces", () => {
    expect(
      expandMacros("{{char}} and {{ User }} meet {{PERSONA}}.", names),
    ).toBe("Lea and Sam meet Lea.");
  });

  test("leaves an unknown macro as written", () => {
    expect(expandMacros("{{bot}} {{char}} {{user", names)).toBe(
      "{{bot}} Lea {{user",
    );
  });

  test("replaces every occurrence and keeps dollar signs literal", () => {
    expect(expandMacros("{{user}}{{user}}", { char: "Lea", user: "$&" })).toBe(
      "$&$&",
    );
  });
});

describe("promptOf macros", () => {
  test("expands the description, greeting and scenario with the user's name", () => {
    const prompt = promptOf(
      {
        ...profile,
        description: "{{char}} adores {{user}}.",
        greeting: "Hi {{user}}, I am {{char}}!",
        scenario: "{{user}} visits {{char}}.",
      },
      "Sam",
    );
    expect(prompt).toBe(
      [
        "You are Lea.",
        "Lea adores Sam.",
        "You open a conversation with this greeting: Hi Sam, I am Lea!",
        "Scenario:\nSam visits Lea.",
      ].join("\n"),
    );
  });

  test("a nickname holding `$&` stays literal", () => {
    expect(promptOf({ ...profile, description: "Hi {{user}}." }, "$&")).toBe(
      "You are Lea.\nHi $&.",
    );
  });
});

describe("promptOf: a conversation's own scenario", () => {
  const withScene = { ...profile, scenario: "The persona's scene." };

  test("replaces the persona's scenario, macros expanded", () => {
    expect(promptOf(withScene, "Ada", "At {{char}}'s, with {{user}}.")).toBe(
      "You are Lea.\nBe brief.\nScenario:\nAt Lea's, with Ada.",
    );
  });

  test("null keeps the persona's; a blank one leaves no scenario at all", () => {
    expect(promptOf(withScene, "Ada", null)).toBe(promptOf(withScene, "Ada"));
    expect(promptOf(withScene, "Ada", "  ")).toBe("You are Lea.\nBe brief.");
  });
});

describe("promptOf, the roleplay convention", () => {
  const block = (user: string) =>
    ROLEPLAY_BLOCK.replaceAll("{{char}}", "Lea").replaceAll("{{user}}", user);

  test("a companion ends with the block, macros expanded", () => {
    const prompt = promptOf(
      { ...profile, type: "companion", roleplay: false },
      "Sam",
    );
    expect(prompt.endsWith(block("Sam"))).toBe(true);
    expect(prompt).not.toContain("{{");
    expect(prompt).toContain("*Lea smiles and sits down.");
    expect(prompt).toContain("((I hope Sam stays.))");
    expect(prompt).toContain("presents several characters");
  });

  test("an assistant has it only with the switch", () => {
    expect(
      promptOf({ ...profile, type: "assistant", roleplay: true }),
    ).toContain("Roleplay convention.");
    expect(
      promptOf({ ...profile, type: "assistant", roleplay: false }),
    ).not.toContain("Roleplay convention.");
    expect(promptOf(profile)).not.toContain("Roleplay convention.");
  });

  test("it comes after the scenario", () => {
    const prompt = promptOf({
      ...profile,
      type: "companion",
      roleplay: false,
      scenario: "A quay.",
    });
    expect(prompt.indexOf("Scenario:")).toBeLessThan(
      prompt.indexOf("Roleplay convention."),
    );
  });
});

describe("promptOf, the narration's register", () => {
  const companion = { ...profile, type: "companion" as const, mature: true };

  test("explicit narration only for a mature persona on an unfiltered model", () => {
    expect(promptOf(companion, "Ada", null, true)).toContain(
      "explicit adult language",
    );
    expect(promptOf(companion, "Ada", null, false)).not.toContain(
      "explicit adult language",
    );
    expect(
      promptOf({ ...companion, mature: false }, "Ada", null, true),
    ).not.toContain("explicit adult language");
  });
});

describe("promptOf, the heat of a mature persona", () => {
  const mature = { ...profile, mature: true };

  test("a mature persona on an unfiltered model ends with its heat block, warm by default", () => {
    const prompt = promptOf(mature, "Ada", null, true);
    expect(prompt).toEndWith(
      expandMacros(HEAT_BLOCKS.warm, { char: "Lea", user: "Ada" }),
    );
    expect(prompt).toContain("Lea is flirtatious");
    expect(prompt).not.toContain("{{");
    expect(promptOf({ ...mature, heat: "hot" }, "Ada", null, true)).toContain(
      "Lea is passionate, bold",
    );
    expect(
      promptOf({ ...mature, heat: "tender" }, "Ada", null, true),
    ).toContain("Lea is affectionate");
  });

  test("no heat block for a non-mature persona or a filtered model", () => {
    expect(promptOf({ ...profile, heat: "hot" }, "Ada", null, true)).toBe(
      promptOf(profile),
    );
    expect(promptOf({ ...mature, heat: "hot" }, "Ada")).toBe(promptOf(profile));
    expect(promptOf({ ...mature, heat: "hot" }, "Ada", null, false)).toBe(
      promptOf(profile),
    );
  });
});
