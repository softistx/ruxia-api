import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSecretFile } from "./wavix";

const dir = mkdtempSync(join(tmpdir(), "wavix-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const fileWith = (mode: number) => {
  const path = join(dir, `secret-${mode.toString(8)}`);
  writeFileSync(path, "x");
  chmodSync(path, mode);
  return path;
};

describe("checkSecretFile", () => {
  test("takes a file of the process's uid readable by it alone", () => {
    expect(() => checkSecretFile(fileWith(0o600))).not.toThrow();
  });

  test("refuses a file others can read", () => {
    expect(() => checkSecretFile(fileWith(0o644))).toThrow("mode 0600");
  });

  test("refuses a file of another uid and a directory", () => {
    const path = fileWith(0o600);
    expect(() => checkSecretFile(path, (process.getuid?.() ?? 0) + 1)).toThrow(
      "uid",
    );
    expect(() => checkSecretFile(dir)).toThrow("regular file");
  });
});
