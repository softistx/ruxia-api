import { describe, expect, test } from "bun:test";
import { relationshipStages } from "./models";
import { promptOf } from "./personas.prompt";
import {
  applyDelta,
  circumstancesBlock,
  effectiveHeat,
  STAGE_BLOCKS,
  STAGE_REMINDERS,
  stageShifted,
} from "./personas.relationship.rules";
import { roleplayReminder } from "./personas.roleplay.rules";

describe("relationship stages", () => {
  test("each stage has a block and a reminder", () => {
    for (const stage of relationshipStages) {
      expect(STAGE_BLOCKS[stage]).toContain("{{char}}");
      expect(STAGE_REMINDERS[stage]).not.toBe("");
    }
    expect(STAGE_BLOCKS.meeting).toContain("no physical intimacy");
    expect(STAGE_BLOCKS.closeness).toContain("does not kiss");
    expect(STAGE_BLOCKS.attraction).toContain("first kiss");
    expect(STAGE_BLOCKS.meeting).toContain("never complies past the stage");
  });

  test("a stage caps the persona's heat", () => {
    expect(effectiveHeat("hot", "meeting")).toBeNull();
    expect(effectiveHeat("hot", "acquaintance")).toBeNull();
    expect(effectiveHeat("hot", "closeness")).toBeNull();
    expect(effectiveHeat("hot", "attraction")).toBe("tender");
    expect(effectiveHeat("warm", "attraction")).toBe("tender");
    expect(effectiveHeat("tender", "attraction")).toBe("tender");
    expect(effectiveHeat("hot", "intimacy")).toBe("hot");
    expect(effectiveHeat("warm", null)).toBe("warm");
  });

  test("stageShifted holds between the first and the last", () => {
    expect(stageShifted("meeting", -1)).toBe("meeting");
    expect(stageShifted("intimacy", 1)).toBe("intimacy");
    expect(stageShifted("closeness", 1)).toBe("attraction");
  });

  test("applyDelta moves the score, then the stage at +3 or -3", () => {
    expect(applyDelta({ stage: "meeting", score: 0 }, 1)).toEqual({
      next: { stage: "meeting", score: 1 },
      change: null,
    });
    expect(applyDelta({ stage: "meeting", score: 2 }, 1)).toEqual({
      next: { stage: "acquaintance", score: 0 },
      change: { from: "meeting", to: "acquaintance" },
    });
    expect(applyDelta({ stage: "closeness", score: -2 }, -1)).toEqual({
      next: { stage: "acquaintance", score: 0 },
      change: { from: "closeness", to: "acquaintance" },
    });
    expect(applyDelta({ stage: "meeting", score: -2 }, -1)).toEqual({
      next: { stage: "meeting", score: -3 },
      change: null,
    });
    expect(applyDelta({ stage: "intimacy", score: 2 }, 1)).toEqual({
      next: { stage: "intimacy", score: 3 },
      change: null,
    });
    expect(applyDelta({ stage: "meeting", score: 1 }, 0).next.score).toBe(1);
  });

  test("the circumstances name the local time and the rule", () => {
    const text = circumstancesBlock(new Date("2026-12-05T20:30:00Z"));
    expect(text).toContain("Saturday, December 5, 2026");
    expect(text).toContain("3:30 PM");
    expect(text).toContain("America/Toronto");
    expect(text).toContain("logical with the circumstances");
  });
});

describe("the prompt and the reminder with a stage", () => {
  const persona = {
    name: "Léa",
    age: 30,
    description: "A baker.",
    scenario: "",
    greeting: null,
    type: "companion" as const,
    mature: true,
    heat: "hot" as const,
  };
  const at = new Date("2026-12-05T20:30:00Z");

  test("below attraction an adult run gets the stage block and no heat block", () => {
    const prompt = promptOf(persona, "Max", null, true, {
      stage: "meeting",
      now: at,
    });
    expect(prompt).toContain("Relationship stage: meeting");
    expect(prompt).toContain("Circumstances.");
    expect(prompt).not.toContain("adult fiction between consenting adults");
    expect(prompt).toContain("Léa");
    expect(prompt).not.toContain("{{");
  });

  test("attraction caps at tender, intimacy uses the persona's heat", () => {
    const attraction = promptOf(persona, "Max", null, true, {
      stage: "attraction",
      now: null,
    });
    expect(attraction).toContain("suggested and sensual");
    const intimacy = promptOf(persona, "Max", null, true, {
      stage: "intimacy",
      now: null,
    });
    expect(intimacy).toContain("passionate, bold and uninhibited");
  });

  test("without a stage the persona's heat applies as before", () => {
    const prompt = promptOf(persona, "Max", null, true);
    expect(prompt).toContain("passionate, bold and uninhibited");
    expect(prompt).not.toContain("Relationship stage");
    expect(prompt).not.toContain("Circumstances.");
  });

  test("the reminder restates the stage", () => {
    const reminder = roleplayReminder(false, "normal", null, "", "closeness");
    expect(reminder).toContain("Relationship stage: closeness");
    expect(roleplayReminder(true, "normal", "warm")).not.toContain(
      "Relationship stage",
    );
  });
});
