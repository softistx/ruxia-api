import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noClavixUsers, serverClavixUsers } from "./clavix-users";

const unavailable = { extensions: { code: "auth.errors.unavailable" } };
const KEYS = [
  "CLAVIX_ISSUER",
  "CLAVIX_MACHINE_CLIENT_ID",
  "CLAVIX_MACHINE_SECRET_FILE",
];
const saved = Object.fromEntries(KEYS.map((key) => [key, Bun.env[key]]));

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete Bun.env[key];
    else Bun.env[key] = saved[key];
  }
});

describe("serverClavixUsers", () => {
  test("noClavixUsers knows nobody", async () => {
    expect(await noClavixUsers.user("sub")).toBeNull();
  });

  test("without the machine client's settings, a read is 503 unavailable", async () => {
    delete Bun.env["CLAVIX_MACHINE_CLIENT_ID"];
    delete Bun.env["CLAVIX_MACHINE_SECRET_FILE"];
    await expect(serverClavixUsers().user("sub")).rejects.toMatchObject(
      unavailable,
    );
  });

  test("a Clavix that answers an error is 503 unavailable, never a 401", async () => {
    const clavix = Bun.serve({
      port: 0,
      fetch: () => new Response("down", { status: 500 }),
    });
    try {
      const dir = mkdtempSync(join(tmpdir(), "ruxia-machine-"));
      const secret = join(dir, "secret");
      writeFileSync(secret, "not-a-real-secret");
      Bun.env["CLAVIX_ISSUER"] = `http://localhost:${clavix.port}`;
      Bun.env["CLAVIX_MACHINE_CLIENT_ID"] = "ruxia-machine";
      Bun.env["CLAVIX_MACHINE_SECRET_FILE"] = secret;
      await expect(serverClavixUsers().user("sub")).rejects.toMatchObject(
        unavailable,
      );
    } finally {
      await clavix.stop(true);
    }
  });

  test("a Clavix that never answers is 503 unavailable once the timeout passes", async () => {
    const clavix = Bun.serve({
      port: 0,
      fetch: () => new Promise<Response>(() => {}),
    });
    try {
      const dir = mkdtempSync(join(tmpdir(), "ruxia-machine-"));
      const secret = join(dir, "secret");
      writeFileSync(secret, "not-a-real-secret");
      Bun.env["CLAVIX_ISSUER"] = `http://localhost:${clavix.port}`;
      Bun.env["CLAVIX_MACHINE_CLIENT_ID"] = "ruxia-machine";
      Bun.env["CLAVIX_MACHINE_SECRET_FILE"] = secret;
      const started = Date.now();
      await expect(serverClavixUsers(200).user("sub")).rejects.toMatchObject(
        unavailable,
      );
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      await clavix.stop(true);
    }
  });
});
