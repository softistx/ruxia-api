import { describe, expect, test } from "bun:test";
import { promptOf, taglineOf } from "./personas.prompt";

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

  test("macros stay plain text", () => {
    expect(
      promptOf({ ...profile, description: "{{char}} meets {{user}}." }),
    ).toBe("You are Lea.\n{{char}} meets {{user}}.");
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
