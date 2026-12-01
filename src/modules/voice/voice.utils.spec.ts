import { describe, expect, test } from "bun:test";
import { boundedBytes, speechText } from "./voice.utils";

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

describe("boundedBytes", () => {
  const streamOf = (...chunks: number[][]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
        controller.close();
      },
    });

  test("reads a stream within the limit", async () => {
    expect([...((await boundedBytes(streamOf([1, 2], [3]), 3)) ?? [])]).toEqual(
      [1, 2, 3],
    );
  });

  test("past the limit it is undefined", async () => {
    expect(await boundedBytes(streamOf([1, 2], [3]), 2)).toBeUndefined();
  });
});
