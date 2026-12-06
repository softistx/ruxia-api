import { describe, expect, test } from "bun:test";
import { SCHEDULE_MAX_MS, SCHEDULE_MIN_MS, sendTimeOk } from "./schedule.rules";

const now = new Date("2026-12-06T12:00:00Z");

describe("schedule rules", () => {
  test("a send time is a minute to thirty days away", () => {
    expect(sendTimeOk(new Date(now.getTime() + SCHEDULE_MIN_MS), now)).toBe(
      true,
    );
    expect(sendTimeOk(new Date(now.getTime() + SCHEDULE_MIN_MS - 1), now)).toBe(
      false,
    );
    expect(sendTimeOk(new Date(now.getTime() + SCHEDULE_MAX_MS), now)).toBe(
      true,
    );
    expect(sendTimeOk(new Date(now.getTime() + SCHEDULE_MAX_MS + 1), now)).toBe(
      false,
    );
    expect(sendTimeOk(new Date(now.getTime() - 1000), now)).toBe(false);
  });
});
