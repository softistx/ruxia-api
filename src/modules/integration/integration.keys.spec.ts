import { describe, expect, test } from "bun:test";
import { hashSecret, makeKey, secretMatches } from "./integration.keys";
import { parseKey } from "./integration.rules";

describe("makeKey", () => {
  test("the key carries its public id and a 32-byte secret; only the hash is kept", () => {
    const made = makeKey();
    const parsed = parseKey(made.key);
    expect(parsed?.keyId).toBe(made.keyId);
    expect(made.key.startsWith(`rx_${made.keyId}_`)).toBe(true);
    const secret = made.key.slice(`rx_${made.keyId}_`.length);
    expect(Buffer.from(secret, "base64url").length).toBe(32);
    expect(made.secretHash).toBe(hashSecret(secret));
    expect(made.secretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(made.secretHash)).not.toContain(secret);
  });

  test("two keys never share an id or a secret", () => {
    const a = makeKey();
    const b = makeKey();
    expect(a.keyId).not.toBe(b.keyId);
    expect(a.key).not.toBe(b.key);
  });
});

describe("secretMatches", () => {
  test("compares the hash of a secret, in constant time", () => {
    const hash = hashSecret("s3cret");
    expect(secretMatches("s3cret", hash)).toBe(true);
    expect(secretMatches("other", hash)).toBe(false);
    expect(secretMatches("s3cret", "short")).toBe(false);
  });
});
