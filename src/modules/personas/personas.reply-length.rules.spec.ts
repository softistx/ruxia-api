import { describe, expect, test } from "bun:test";
import {
  REPLY_LENGTH_PLANS,
  replyLengthOf,
} from "./personas.reply-length.rules";

describe("replyLengthOf", () => {
  test("a chosen length wins, else normal for every type", () => {
    expect(replyLengthOf({ replyLength: null })).toBe("normal");
    expect(replyLengthOf({})).toBe("normal");
    expect(replyLengthOf({ replyLength: "short" })).toBe("short");
    expect(replyLengthOf({ replyLength: "long" })).toBe("long");
  });
});

describe("REPLY_LENGTH_PLANS", () => {
  test("the five lengths, ceilings growing from short to long", () => {
    expect(Object.keys(REPLY_LENGTH_PLANS)).toEqual([
      "short",
      "concise",
      "normal",
      "detailed",
      "long",
    ]);
    expect(REPLY_LENGTH_PLANS.concise.maxTokens).toBe(700);
    expect(REPLY_LENGTH_PLANS.concise.instruction).toContain(
      "one short paragraph",
    );
    expect(REPLY_LENGTH_PLANS.detailed.maxTokens).toBe(2500);
    expect(REPLY_LENGTH_PLANS.detailed.instruction).toContain(
      "developed paragraphs",
    );
    expect(REPLY_LENGTH_PLANS.short.maxTokens).toBe(400);
    expect(REPLY_LENGTH_PLANS.short.instruction).toContain(
      "1 to 3 short sentences",
    );
    expect(REPLY_LENGTH_PLANS.normal.maxTokens).toBe(1200);
    expect(REPLY_LENGTH_PLANS.long).toEqual({
      instruction: null,
      maxTokens: null,
    });
  });
});
