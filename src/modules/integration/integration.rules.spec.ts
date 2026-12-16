import { describe, expect, test } from "bun:test";
import {
  holdsScopes,
  isClientId,
  isNamespace,
  machineBearer,
  machineScopes,
  normalScopes,
  parseKey,
  serviceBearer,
} from "./integration.rules";

describe("namespaces", () => {
  test("1 to 64 characters of letters, digits, dot, underscore, hyphen", () => {
    for (const ok of ["a", "Tenant_1.v-2", "x".repeat(64)]) {
      expect(isNamespace(ok)).toBe(true);
    }
    for (const bad of ["", "x".repeat(65), "a b", "a/b", "é", "a:b"]) {
      expect(isNamespace(bad)).toBe(false);
    }
  });
});

describe("scopes", () => {
  test("a subset is held; duplicates collapse", () => {
    expect(holdsScopes(["calls", "messages"], ["calls"])).toBe(true);
    expect(holdsScopes(["calls"], ["calls", "messages"])).toBe(false);
    expect(normalScopes(["calls", "calls"])).toEqual(["calls"]);
  });
});

describe("the bearer", () => {
  test("only an rx_ bearer is a service key", () => {
    expect(serviceBearer("Bearer rx_abc")).toBe("rx_abc");
    expect(serviceBearer("Bearer eyJabc")).toBeNull();
    expect(serviceBearer("DPoP rx_abc")).toBeNull();
    expect(serviceBearer(null)).toBeNull();
  });

  test("a key is rx_<16 hex>_<43 or more base64url>", () => {
    const secret = "a".repeat(43);
    expect(parseKey(`rx_0123456789abcdef_${secret}`)).toMatchObject({
      keyId: "0123456789abcdef",
    });
    expect(parseKey(`rx_0123456789abcde_${secret}`)).toBeNull();
    expect(parseKey("rx_0123456789abcdef_short")).toBeNull();
    expect(parseKey("nope")).toBeNull();
  });
});

describe("machine tokens", () => {
  const jwtOf = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

  test("machineScopes keeps the integration scopes a token holds", () => {
    expect(machineScopes("integration:calls openid")).toEqual(["calls"]);
    expect(
      machineScopes("integration:messages  integration:calls").sort(),
    ).toEqual(["calls", "messages"]);
    expect(machineScopes("")).toEqual([]);
    expect(machineScopes("integration:other calls")).toEqual([]);
  });

  test("isClientId takes 1 to 200 characters without a space", () => {
    expect(isClientId("client-a")).toBe(true);
    expect(isClientId("")).toBe(false);
    expect(isClientId("a b")).toBe(false);
    expect(isClientId("x".repeat(201))).toBe(false);
  });

  test("machineBearer picks a bearer of the audience, never a key", () => {
    const token = jwtOf({ aud: ["x", "res"] });
    expect(machineBearer(`Bearer ${token}`, "res")).toBe(token);
    expect(machineBearer(`Bearer ${jwtOf({ aud: "res" })}`, "res")).not.toBe(
      null,
    );
    expect(machineBearer(`Bearer ${jwtOf({ aud: "other" })}`, "res")).toBe(
      null,
    );
    expect(machineBearer("Bearer rx_abc_def", "res")).toBe(null);
    expect(machineBearer("Bearer not-a-jwt", "res")).toBe(null);
    expect(machineBearer("Basic abc", "res")).toBe(null);
    expect(machineBearer(null, "res")).toBe(null);
  });
});
