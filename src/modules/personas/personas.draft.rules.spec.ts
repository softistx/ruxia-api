import { describe, expect, test } from "bun:test";
import { draftSystemPrompt, draftUserMessage } from "./personas.draft.prompt";
import {
  CREATIVITY_PLANS,
  cut,
  DRAFT_CAPS,
  DRAFT_MAX_TOKENS,
  descriptionAsk,
  draftMaxTokens,
  jsonOf,
  parseDraft,
  unquoteSpeech,
} from "./personas.draft.rules";

const good = {
  name: "Mira",
  tagline: "A calm\nstargazer",
  age: 30,
  description: "Appearance: tall.",
  scenario: "",
  greeting: "*waves* Hello",
  suggestedType: "COMPANION",
  suggestedReplyLength: "Long",
  suggestedRoleplay: true,
};
const asked = { type: "assistant", mature: false } as const;

describe("jsonOf", () => {
  test("reads bare JSON, a fenced block and JSON inside prose", () => {
    expect(jsonOf('{"a":1}')).toEqual({ a: 1 });
    expect(jsonOf('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(jsonOf('Sure! {"a":3} Enjoy.')).toEqual({ a: 3 });
    expect(jsonOf("no json here")).toBeUndefined();
  });
});

describe("parseDraft", () => {
  test("reads a draft, one-lining the tagline and lowercasing the suggestions", () => {
    const parsed = parseDraft(JSON.stringify(good), asked);
    expect(parsed).toMatchObject({
      ok: true,
      draft: {
        name: "Mira",
        tagline: "A calm stargazer",
        suggestedType: "companion",
        suggestedReplyLength: "long",
        suggestedRoleplay: true,
      },
    });
  });

  test("cuts every field to its cap", () => {
    const parsed = parseDraft(
      JSON.stringify({
        ...good,
        name: "n".repeat(200),
        tagline: "t".repeat(400),
        description: "d".repeat(40_000),
        scenario: "s".repeat(5000),
        greeting: "g".repeat(2000),
      }),
      asked,
    );
    if (!parsed.ok) throw new Error("expected a draft");
    expect(parsed.draft.name).toHaveLength(80);
    expect(parsed.draft.tagline.length).toBeLessThanOrEqual(DRAFT_CAPS.tagline);
    expect(parsed.draft.description).toHaveLength(DRAFT_CAPS.description);
    expect(parsed.draft.scenario).toHaveLength(DRAFT_CAPS.scenario);
    expect(parsed.draft.greeting).toHaveLength(DRAFT_CAPS.greeting);
  });

  test("falls back on unknown suggestions and a bad age", () => {
    const parsed = parseDraft(
      JSON.stringify({
        ...good,
        age: 900,
        suggestedType: "robot",
        suggestedReplyLength: "huge",
        suggestedRoleplay: "yes",
      }),
      { type: "companion", mature: false },
    );
    expect(parsed).toMatchObject({
      ok: true,
      draft: {
        age: 150,
        suggestedType: "companion",
        suggestedReplyLength: "normal",
        suggestedRoleplay: true,
      },
    });
  });

  test("a mature draft is at least 18, whatever the model said", () => {
    const mature = { type: "companion", mature: true } as const;
    expect(
      parseDraft(JSON.stringify({ ...good, age: 16 }), mature),
    ).toMatchObject({ ok: true, draft: { age: 18 } });
    expect(
      parseDraft(JSON.stringify({ ...good, age: null }), mature),
    ).toMatchObject({ ok: true, draft: { age: 18 } });
  });

  test("refuses what is not an object, or lacks a name or a description", () => {
    expect(parseDraft("nope", asked)).toMatchObject({ ok: false });
    expect(parseDraft("[1]", asked)).toMatchObject({ ok: false });
    expect(
      parseDraft(JSON.stringify({ ...good, name: " " }), asked),
    ).toMatchObject({ ok: false, issue: expect.stringContaining("name") });
    expect(
      parseDraft(JSON.stringify({ ...good, description: "" }), asked),
    ).toMatchObject({ ok: false });
  });
});

describe("cut", () => {
  test("keeps a short text and cuts a long one at a word", () => {
    expect(cut("short", 10)).toBe("short");
    expect(cut("one two three four", 14)).toBe("one two three");
  });

  test("ends on the last whole sentence when one ends in the second half", () => {
    const text = "She smiles. He waves back at her. Then the door opens slowly";
    expect(cut(text, 50)).toBe("She smiles. He waves back at her.");
    expect(cut("*Elle sourit.* Bonjour toi, comment vas-tu ce soir", 25)).toBe(
      "*Elle sourit.*",
    );
  });
});

describe("lengths asked", () => {
  test("an improvement never shrinks a long description and stays under the cap", () => {
    expect(descriptionAsk(0)).toBe(3000);
    expect(descriptionAsk(8000)).toBe(8000);
    expect(descriptionAsk(30_000)).toBe(27_000);
  });

  test("the token budget grows with the description asked", () => {
    expect(draftMaxTokens(3000)).toBe(DRAFT_MAX_TOKENS + 1200);
    expect(draftMaxTokens(27_000)).toBeGreaterThan(14_000);
  });
});

describe("prompts", () => {
  test("the system prompt is in the member's language and asks for strict JSON", () => {
    const en = draftSystemPrompt({
      locale: "en",
      type: "companion",
      mature: false,
      creativity: "balanced",
    });
    const fr = draftSystemPrompt({
      locale: "fr",
      type: "assistant",
      mature: true,
      creativity: "creative",
    });
    expect(en).toContain("Write every field in English");
    expect(en).toContain("*she smiles, hoping you stay*");
    expect(en).toContain('"suggestedReplyLength"');
    expect(en).toContain("joint name");
    expect(en).toContain("**Léa :** Hi.");
    expect(fr).toContain("un nom commun");
    expect(fr).toContain("**Léa :** Salut.");
    expect(fr).toContain("en français");
    expect(fr).toContain("au moins 18 ans");
    expect(fr).toContain(CREATIVITY_PLANS.creative.guidance.fr);
  });

  test("the user message carries the request, the base and the instruction", () => {
    const text = draftUserMessage({
      locale: "en",
      prompt: " a pirate ",
      instruction: "make her older",
      base: {
        kind: "draft",
        fields: {
          name: "Mira",
          tagline: "",
          age: 20,
          description: "d",
          scenario: "",
          greeting: "",
        },
      },
    });
    expect(text).toContain("a pirate");
    expect(text).toContain('"name":"Mira"');
    expect(text).toContain("make her older");
  });

  test("creativity maps to rising temperatures", () => {
    expect(CREATIVITY_PLANS.faithful.temperature).toBeLessThan(
      CREATIVITY_PLANS.balanced.temperature,
    );
    expect(CREATIVITY_PLANS.balanced.temperature).toBeLessThan(
      CREATIVITY_PLANS.creative.temperature,
    );
  });
});

describe("unquoteSpeech", () => {
  test("drops the quotation marks around speech, never inside an action", () => {
    expect(
      unquoteSpeech(
        "*Elle pose le couteau.* « Tu es rentré. » *Elle dit « bon ».*",
      ),
    ).toBe("*Elle pose le couteau.* Tu es rentré. *Elle dit « bon ».*");
    expect(unquoteSpeech('*She waves.* "Hi there."')).toBe(
      "*She waves.* Hi there.",
    );
  });
});
