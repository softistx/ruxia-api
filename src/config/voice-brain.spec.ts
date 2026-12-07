import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brainCredentialFrom } from "./voice-brain";

const dir = mkdtempSync(join(tmpdir(), "brain-secret-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const secret = "x".repeat(40);
function fileOf(content: string, mode: number) {
  const path = join(dir, `${Math.random()}`);
  writeFileSync(path, content);
  chmodSync(path, mode);
  return path;
}

describe("brainCredentialFrom", () => {
  test("accepts the secret and nothing else", () => {
    const credential = brainCredentialFrom(fileOf(`${secret}\n`, 0o600));
    expect(credential.accepts(secret)).toBe(true);
    expect(credential.accepts(`${secret}x`)).toBe(false);
    expect(credential.accepts("")).toBe(false);
  });

  test("refuses a file others can read", () => {
    expect(() => brainCredentialFrom(fileOf(secret, 0o644))).toThrow(/0600/);
  });

  test("refuses a short secret, without naming it", () => {
    const path = fileOf("short", 0o600);
    expect(() => brainCredentialFrom(path)).toThrow(/fewer than 32/);
    try {
      brainCredentialFrom(path);
    } catch (error) {
      expect(String(error)).not.toContain("short");
    }
  });
});
