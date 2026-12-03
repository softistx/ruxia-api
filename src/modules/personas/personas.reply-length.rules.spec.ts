import { describe, expect, test } from "bun:test";
import {
  REPLY_LENGTH_PLANS,
  replyLengthOf,
} from "./personas.reply-length.rules";

describe("replyLengthOf", () => {
  test("a chosen length wins, else the default of the type", () => {
    expect(replyLengthOf({ type: "companion", replyLength: null })).toBe(
      "short",
    );
    expect(replyLengthOf({ type: "assistant" })).toBe("normal");
    expect(replyLengthOf({})).toBe("normal");
    expect(replyLengthOf({ type: "companion", replyLength: "long" })).toBe(
      "long",
    );
  });
});

describe("REPLY_LENGTH_PLANS", () => {
  test("the three lengths", () => {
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
