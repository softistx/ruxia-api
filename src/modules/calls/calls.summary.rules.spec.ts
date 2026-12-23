import { describe, expect, test } from "bun:test";
import {
  SUMMARY_INPUT_MAX,
  summaryInput,
  summaryOf,
  summaryPayers,
} from "./calls.summary.rules";

describe("call summary rules", () => {
  test("the transcript is fenced, a line per sentence, and capped", () => {
    expect(
      summaryInput([
        { speaker: "Ada", text: "Bonjour" },
        { speaker: "Bob", text: "Salut" },
      ]),
    ).toBe("<call>\nAda: Bonjour\nBob: Salut\n</call>");
    const long = summaryInput([
      { speaker: "Ada", text: "a".repeat(SUMMARY_INPUT_MAX * 2) },
    ]);
    expect(long.length).toBeLessThan(SUMMARY_INPUT_MAX + 30);
  });

  test("a blank answer is no summary", () => {
    expect(summaryOf("  \n")).toBeNull();
    expect(summaryOf(" Vu. ")).toBe("Vu.");
  });

  test("the starter pays first, never somebody who refused", () => {
    expect(summaryPayers("a", ["b", "a", "c"], new Set())).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(summaryPayers("a", ["b", "c"], new Set(["a", "c"]))).toEqual(["b"]);
  });
});
