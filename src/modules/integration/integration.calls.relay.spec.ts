import { describe, expect, test } from "bun:test";
import { CloseParticipantError } from "@softistx/wavix-server";
import { loggingRelayAdmin, relayAdminOf } from "./integration.calls.relay";

const minter = { mintAdmin: async () => "admin" };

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

describe("the relay admin over wavix", () => {
  test("closes through wavix with the room, the participant and the url", async () => {
    const seen: Record<string, unknown>[] = [];
    const relay = relayAdminOf({
      minter,
      relayUrl: "http://relay:7452",
      log: () => {},
      close: async (options) => {
        seen.push(options as unknown as Record<string, unknown>);
        return 2;
      },
    });
    expect(
      await relay.closeParticipant({ room: "i-a-b", participant: "p-1" }),
    ).toBe(2);
    expect(seen[0]).toMatchObject({
      relayUrl: "http://relay:7452",
      room: "i-a-b",
      participant: "p-1",
    });
  });

  test("a refusal is logged with its reason and never thrown", async () => {
    const logged: string[] = [];
    const relay = relayAdminOf({
      minter,
      relayUrl: "http://relay:7452",
      log: (message) => logged.push(message),
      close: async () => {
        throw new CloseParticipantError("unreachable");
      },
    });
    expect(await relay.closeParticipant({ room: "r", participant: "p" })).toBe(
      0,
    );
    expect(logged).toEqual(["relay: sessions not closed (unreachable)"]);
  });

  test("any other failure is logged without its message", async () => {
    const logged: string[] = [];
    const relay = relayAdminOf({
      minter,
      relayUrl: "http://relay:7452",
      log: (message) => logged.push(message),
      close: async () => {
        throw new Error("secret detail");
      },
    });
    expect(await relay.closeParticipant({ room: "r", participant: "p" })).toBe(
      0,
    );
    expect(logged[0]).not.toContain("secret");
  });
});
