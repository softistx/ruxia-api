import { describe, expect, test } from "bun:test";
import { specLiveAccess } from "~/call-live";
import { LIVE_TOKEN_SECONDS } from "./integration.calls.live.access";

const claims = { app: "app-1", call: "call-1", key: "p-abc" };

describe("live access", () => {
  test("a token verifies to what was signed, and nothing else does", () => {
    const token = specLiveAccess.sign(claims);
    expect(specLiveAccess.verify(token)).toEqual(claims);
    expect(specLiveAccess.verify(`${token}x`)).toBeNull();
    expect(specLiveAccess.verify("")).toBeNull();
    expect(specLiveAccess.verify("not-a-token")).toBeNull();
  });

  test("the stream's address is the origin's and the token lasts 10 minutes", () => {
    expect(specLiveAccess.url("c1")).toBe(
      "http://api.test/integration/calls/c1/live",
    );
    expect(specLiveAccess.seconds).toBe(LIVE_TOKEN_SECONDS);
    expect(LIVE_TOKEN_SECONDS).toBe(600);
  });
});
