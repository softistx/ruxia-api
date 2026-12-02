import { describe, expect, test } from "bun:test";
import { speechText } from "./voice.utils";

describe("speechText", () => {
  test("joins the text parts, one paragraph each", () => {
    expect(
      speechText([
        { type: "text", text: " Hello " } as never,
        { type: "text", text: "World" } as never,
      ]),
    ).toBe("Hello\n\nWorld");
  });

  test("leaves out reasoning, tools, blank text and non-text parts", () => {
    expect(
      speechText([
        { type: "reasoning", text: "thinking" } as never,
        { type: "text", text: "   " } as never,
        { type: "tool-search", input: {} } as never,
        { type: "text", text: 4 } as never,
      ]),
    ).toBe("");
  });
});
