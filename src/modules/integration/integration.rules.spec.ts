import { describe, expect, test } from "bun:test";
import {
  holdsScopes,
  isNamespace,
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
