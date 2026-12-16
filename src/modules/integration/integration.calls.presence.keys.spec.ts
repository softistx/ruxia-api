import { describe, expect, test } from "bun:test";
import { relayEventKeysOf } from "./integration.calls.presence.keys";

const X1 = "A".repeat(43);
const X2 = "b".repeat(43);

describe("relayEventKeysOf", () => {
  test("unset or blank is no key", () => {
    expect(relayEventKeysOf(undefined)).toEqual([]);
    expect(relayEventKeysOf("  ")).toEqual([]);
  });
  test("a bare key, and kid:x entries for a rotation", () => {
    expect(relayEventKeysOf(X1)).toEqual([X1]);
    expect(relayEventKeysOf(`old:${X1}, new:${X2}`)).toEqual([
      { kid: "old", x: X1 },
      { kid: "new", x: X2 },
    ]);
  });
  test("a malformed entry stops the start", () => {
    expect(() => relayEventKeysOf("short")).toThrow();
    expect(() => relayEventKeysOf(`a:b:${X1}`)).toThrow();
    expect(() => relayEventKeysOf(`:${X1}`)).toThrow();
  });
});
