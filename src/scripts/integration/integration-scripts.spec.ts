import { describe, expect, test } from "bun:test";
import { appMongo } from "../../config/db";
import { unthrottled } from "../../limits/ports";
import { IntegrationService } from "../../modules/integration/integration.service";
import { InvalidArguments } from "../operator.errors";
import { parseArgs } from "./args";
import { runCommand } from "./run";

describe("parseArgs", () => {
  test("create-app takes a name and scopes", () => {
    expect(parseArgs(["create-app", "consumer", "calls", "messages"])).toEqual({
      help: false,
      run: {
        command: "create-app",
        name: "consumer",
        scopes: ["calls", "messages"],
      },
    });
  });

  test("refuses missing, unknown and odd arguments", () => {
    for (const argv of [
      [],
      ["nope"],
      ["create-app"],
      ["create-app", "x"],
      ["create-app", "x", "bogus"],
      ["create-key"],
      ["create-key", "id", "bogus"],
      ["revoke-key"],
      ["revoke-key", "not-hex"],
      ["revoke-key", "0123456789abcdef", "extra"],
      ["create-key", "id", "--x"],
    ]) {
      expect(() => parseArgs(argv)).toThrow(InvalidArguments);
    }
  });

  test("--help answers the usage", () => {
    expect(parseArgs(["--help"])).toEqual({ help: true });
  });
});

describe("runCommand", () => {
  test("creates an app, a key printed once, then revokes it", async () => {
    await appMongo.db.integrationKeys.raw.deleteMany({});
    await appMongo.db.integrationApps.raw.deleteMany({});
    const service = new IntegrationService({
      mongo: appMongo,
      limit: unthrottled.integrations,
      now: () => new Date(),
    });
    const [appLine] = await runCommand(service, {
      command: "create-app",
      name: "script-app",
      scopes: ["calls"],
    });
    const appId = /^app (\w+) /.exec(appLine as string)?.[1] as string;
    const lines = await runCommand(service, {
      command: "create-key",
      appId,
      scopes: [],
    });
    expect(lines).toHaveLength(1);
    const key = lines[0] as string;
    expect(key).toMatch(/^rx_[0-9a-f]{16}_/);
    expect((await service.authenticate(key)).appName).toBe("script-app");
    const keyId = key.slice(3, 19);
    expect(await runCommand(service, { command: "revoke-key", keyId })).toEqual(
      [`key ${keyId} revoked`],
    );
    await expect(service.authenticate(key)).rejects.toMatchObject({
      extensions: { code: "integration.errors.unauthorized" },
    });
    await appMongo.db.integrationKeys.raw.deleteMany({});
    await appMongo.db.integrationApps.raw.deleteMany({});
  });
});
