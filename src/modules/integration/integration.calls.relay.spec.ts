import { describe, expect, test } from "bun:test";
import { loggingRelayAdmin } from "./integration.calls.relay";

describe("the logging relay admin", () => {
  test("closes nothing and says so", async () => {
    const logged: string[] = [];
    const relay = loggingRelayAdmin((message) => logged.push(message));
    expect(await relay.closeParticipant({ room: "r", participant: "p" })).toBe(
      0,
    );
    expect(logged).toHaveLength(1);
  });
});
