import { describe, expect, test } from "bun:test";
import {
  cleanPoll,
  cleanVote,
  closeTimeOk,
  isOpen,
  POLL_CLOSE_MAX_MS,
  POLL_CLOSE_MIN_MS,
  POLL_OPTIONS_MAX,
  POLL_QUESTION_MAX,
} from "./polls.rules";

const now = new Date("2026-12-06T12:00:00Z");

describe("poll rules", () => {
  test("a poll keeps its trimmed options once each, with ids", () => {
    expect(
      cleanPoll("  Où  manger ? ", [" Pizza", "pizza", "", "Sushi"]),
    ).toEqual({
      question: "Où manger ?",
      options: [
        { id: "o1", text: "Pizza" },
        { id: "o2", text: "Sushi" },
      ],
    });
  });

  test("a poll needs a question and two to ten options", () => {
    expect(cleanPoll("", ["a", "b"])).toBeNull();
    expect(cleanPoll("x".repeat(POLL_QUESTION_MAX + 1), ["a", "b"])).toBeNull();
    expect(cleanPoll("q", ["a", "A"])).toBeNull();
    expect(cleanPoll("q", ["a", "x".repeat(81)])).toBeNull();
    const many = Array.from(
      { length: POLL_OPTIONS_MAX + 1 },
      (_, i) => `o${i}`,
    );
    expect(cleanPoll("q", many)).toBeNull();
  });

  test("a closing time is a minute to 30 days away", () => {
    expect(closeTimeOk(new Date(now.getTime() + POLL_CLOSE_MIN_MS), now)).toBe(
      true,
    );
    expect(closeTimeOk(new Date(now.getTime() + 1000), now)).toBe(false);
    expect(
      closeTimeOk(new Date(now.getTime() + POLL_CLOSE_MAX_MS + 1), now),
    ).toBe(false);
  });

  test("a poll is open until closed or past its time", () => {
    expect(isOpen({ closesAt: null, closedAt: null }, now)).toBe(true);
    expect(isOpen({ closesAt: now, closedAt: null }, now)).toBe(false);
    expect(isOpen({ closesAt: null, closedAt: now }, now)).toBe(false);
  });

  test("a vote keeps known options, one only when single choice", () => {
    const single = { options: [{ id: "o1" }, { id: "o2" }], multiple: false };
    expect(cleanVote(single, ["o1"])).toEqual(["o1"]);
    expect(cleanVote(single, ["o1", "o2"])).toBeNull();
    expect(cleanVote(single, ["zz"])).toBeNull();
    expect(
      cleanVote({ ...single, multiple: true }, ["o1", "o2", "o1"]),
    ).toEqual(["o1", "o2"]);
  });
});
