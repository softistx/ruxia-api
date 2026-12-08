import { describe, expect, test } from "bun:test";
import {
  evaluationDue,
  evaluationTranscript,
  parseDelta,
  relationshipOf,
} from "./conversations.relationship.rules";

describe("relationship progression rules", () => {
  test("an evaluation is due on every 4th member message", () => {
    expect([0, 1, 3, 4, 5, 8].map(evaluationDue)).toEqual([
      false,
      false,
      false,
      true,
      false,
      true,
    ]);
  });

  test("a conversation without a relationship stands at the start stage", () => {
    expect(relationshipOf({ relationship: null }, "closeness")).toMatchObject({
      stage: "closeness",
      score: 0,
      changes: [],
    });
    expect(relationshipOf({ relationship: null }).stage).toBe("meeting");
    const at = new Date(5);
    expect(
      relationshipOf(
        {
          relationship: {
            stage: "attraction",
            score: -2,
            updatedAt: at,
            changes: [],
          },
        },
        "meeting",
      ),
    ).toMatchObject({ stage: "attraction", score: -2, updatedAt: at });
  });

  test("the transcript keeps the last 12 non-empty messages under their names", () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `m${i}`,
    }));
    const text = evaluationTranscript(
      [...lines, { role: "user", text: "  " }],
      { char: "Léa", user: "Max" },
      "closeness",
    );
    expect(text).toContain("stage so far: closeness");
    expect(text).toContain("Max: m8");
    expect(text).not.toContain("m7");
    expect(text).toContain("Léa: m19");
  });

  test("parseDelta reads -1, 0 and 1 and nothing else", () => {
    expect(parseDelta('{"delta": 1}')).toBe(1);
    expect(parseDelta('Sure.\n```json\n{"delta": -1}\n```')).toBe(-1);
    expect(parseDelta('{"delta":"1"}')).toBe(1);
    expect(parseDelta('{"delta": 0}')).toBe(0);
    expect(parseDelta('{"delta": 2}')).toBe(0);
    expect(parseDelta('{"delta": 0.5}')).toBe(0);
    expect(parseDelta('{"delta": null}')).toBe(0);
    expect(parseDelta('{"other": 1}')).toBe(0);
    expect(parseDelta("{delta: 1}")).toBe(0);
    expect(parseDelta("")).toBe(0);
    expect(parseDelta("deepened")).toBe(0);
  });
});
