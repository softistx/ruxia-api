import { describe, expect, test } from "bun:test";
import { chatText } from "./integration.calls.chat.rules";

describe("chatText", () => {
  test("trims, and keeps 1 to 2000 characters", () => {
    expect(chatText("  hello \n")).toBe("hello");
    expect(chatText("a".repeat(2000))).toHaveLength(2000);
  });

  test("refuses a blank text and one past 2000 characters", () => {
    expect(chatText("   \n ")).toBeNull();
    expect(chatText("")).toBeNull();
    expect(chatText("a".repeat(2001))).toBeNull();
  });
});
