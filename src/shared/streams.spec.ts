import { describe, expect, test } from "bun:test";
import { boundedBytes, cappedStream } from "./streams";

const streamOf = (...chunks: number[][]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
      controller.close();
    },
  });

describe("boundedBytes", () => {
  test("reads a stream within the limit", async () => {
    expect([...((await boundedBytes(streamOf([1, 2], [3]), 3)) ?? [])]).toEqual(
      [1, 2, 3],
    );
  });

  test("past the limit it is undefined", async () => {
    expect(await boundedBytes(streamOf([1, 2], [3]), 2)).toBeUndefined();
  });
});

describe("cappedStream", () => {
  const tooLarge = () => new Error("large");
  const tooSlow = () => new Error("slow");

  test("passes a stream within its limit and ends once", async () => {
    let ended = 0;
    const out = cappedStream(streamOf([1, 2], [3]), {
      limit: 3,
      tooLarge,
      ms: 1000,
      tooSlow,
      onEnd: () => {
        ended += 1;
      },
    });
    expect((await new Response(out).arrayBuffer()).byteLength).toBe(3);
    expect(ended).toBe(1);
  });

  test("errors a stream past its limit, and cancels the source", async () => {
    let cancelled = false;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    });
    let ended = 0;
    const out = cappedStream(source, {
      limit: 6,
      tooLarge,
      onEnd: () => {
        ended += 1;
      },
    });
    await expect(new Response(out).arrayBuffer()).rejects.toThrow("large");
    expect(cancelled).toBe(true);
    expect(ended).toBe(1);
  });

  test("errors a stream that stalls past its deadline", async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
    });
    const out = cappedStream(stalled, {
      limit: 1000,
      tooLarge,
      ms: 20,
      tooSlow,
    });
    await expect(new Response(out).arrayBuffer()).rejects.toThrow("slow");
  });

  test("a reader that cancels ends it and tells onCancel", async () => {
    let reason: unknown;
    let ended = 0;
    const out = cappedStream(new ReadableStream<Uint8Array>({}), {
      limit: 10,
      tooLarge,
      onEnd: () => {
        ended += 1;
      },
      onCancel: (r) => {
        reason = r;
      },
    });
    await out.cancel("bye");
    expect(reason).toBe("bye");
    expect(ended).toBe(1);
  });
});
