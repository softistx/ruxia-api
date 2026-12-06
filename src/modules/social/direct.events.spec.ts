import { describe, expect, test } from "bun:test";
import { localDirectEvents } from "./direct.events";

describe("localDirectEvents", () => {
  test("delivers to the member's open stream and ends on abort", async () => {
    const hub = localDirectEvents();
    const abort = new AbortController();
    const got: unknown[] = [];
    const reading = (async () => {
      for await (const event of hub.subscribe("a", abort.signal)) {
        got.push(event);
        if (got.length === 1) abort.abort();
      }
    })();
    await Bun.sleep(5);
    await hub.publish("b", {
      type: "typing",
      conversationId: "c",
      memberId: "b",
      on: true,
    });
    await hub.publish("a", {
      type: "message",
      conversationId: "c",
      messageId: "m",
      change: "new",
    });
    await reading;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: "message", messageId: "m" });
  });
});
