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
      ["set-webhook"],
      ["set-webhook", "id"],
      ["set-webhook", "id", "https://a.example", "extra"],
      ["remove-webhook"],
      ["rotate-webhook-secret", "id", "extra"],
      ["test-webhook"],
      ["test-webhook", "id", "--x"],
    ]) {
      expect(() => parseArgs(argv)).toThrow(InvalidArguments);
    }
  });

  test("the webhook commands take an app id (and an address)", () => {
    expect(parseArgs(["set-webhook", "a1", "https://c.example/h"])).toEqual({
      help: false,
      run: { command: "set-webhook", appId: "a1", url: "https://c.example/h" },
    });
    for (const command of [
      "remove-webhook",
      "rotate-webhook-secret",
      "test-webhook",
    ] as const) {
      expect(parseArgs([command, "a1"])).toEqual({
        help: false,
        run: { command, appId: "a1" },
      });
    }
  });

  test("set-client takes an app id and a client id, or - to clear", () => {
    expect(parseArgs(["set-client", "a1", "client-a"])).toEqual({
      help: false,
      run: { command: "set-client", appId: "a1", clientId: "client-a" },
    });
    expect(parseArgs(["set-client", "a1", "-"])).toEqual({
      help: false,
      run: { command: "set-client", appId: "a1", clientId: null },
    });
    expect(() => parseArgs(["set-client", "a1"])).toThrow(InvalidArguments);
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
    const none = {} as never;
    const [appLine] = (
      await runCommand(service, none, {
        command: "create-app",
        name: "script-app",
        scopes: ["calls"],
      })
    ).out;
    const appId = /^app (\w+) /.exec(appLine as string)?.[1] as string;
    const { out: lines } = await runCommand(service, none, {
      command: "create-key",
      appId,
      scopes: [],
    });
    expect(lines).toHaveLength(1);
    const key = lines[0] as string;
    expect(key).toMatch(/^rx_[0-9a-f]{16}_/);
    expect((await service.authenticate(key)).appName).toBe("script-app");
    const keyId = key.slice(3, 19);
    expect(
      await runCommand(service, none, { command: "revoke-key", keyId }),
    ).toEqual({ out: [`key ${keyId} revoked`], err: [] });
    await expect(service.authenticate(key)).rejects.toMatchObject({
      extensions: { code: "integration.errors.unauthorized" },
    });
    await appMongo.db.integrationKeys.raw.deleteMany({});
    await appMongo.db.integrationApps.raw.deleteMany({});
  });

  test("set-client links a Clavix client, then clears it", async () => {
    await appMongo.db.integrationApps.raw.deleteMany({});
    const service = new IntegrationService({
      mongo: appMongo,
      limit: unthrottled.integrations,
      now: () => new Date(),
    });
    const none = {} as never;
    const [appLine] = (
      await runCommand(service, none, {
        command: "create-app",
        name: "client-app",
        scopes: ["calls"],
      })
    ).out;
    const appId = /^app (\w+) /.exec(appLine as string)?.[1] as string;
    expect(
      (
        await runCommand(service, none, {
          command: "set-client",
          appId,
          clientId: "client-a",
        })
      ).out[0],
    ).toContain("client-a linked");
    expect(
      (
        await runCommand(service, none, {
          command: "set-client",
          appId,
          clientId: null,
        })
      ).out[0],
    ).toContain("no Clavix client");
    await appMongo.db.integrationApps.raw.deleteMany({});
  });
});

describe("runCommand, the webhook commands (fakes)", () => {
  const calls: unknown[][] = [];
  const webhooks = {
    set: async (id: string, url: string | null) => {
      calls.push(["set", id, url]);
      return {
        app: {},
        secret: url === "https://new.example" ? "whsec_x" : null,
      };
    },
    rotate: async (id: string) => {
      calls.push(["rotate", id]);
      return { app: {}, secret: "whsec_rotated" };
    },
    test: async (id: string) => {
      calls.push(["test", id]);
      return { _id: "d1", status: "pending" };
    },
  } as never;
  const none = {} as never;

  test("set-webhook prints a made secret alone on stdout", async () => {
    expect(
      await runCommand(none, webhooks, {
        command: "set-webhook",
        appId: "a1",
        url: "https://new.example",
      }),
    ).toEqual({ out: ["whsec_x"], err: [] });
  });

  test("set-webhook with a kept secret prints a note on stderr only", async () => {
    const result = await runCommand(none, webhooks, {
      command: "set-webhook",
      appId: "a1",
      url: "https://old.example",
    });
    expect(result.out).toEqual([]);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toContain("kept");
  });

  test("remove, rotate and test", async () => {
    expect(
      await runCommand(none, webhooks, {
        command: "remove-webhook",
        appId: "a1",
      }),
    ).toEqual({ out: ["webhook of app a1 removed"], err: [] });
    expect(calls).toContainEqual(["set", "a1", null]);
    expect(
      await runCommand(none, webhooks, {
        command: "rotate-webhook-secret",
        appId: "a1",
      }),
    ).toEqual({ out: ["whsec_rotated"], err: [] });
    expect(
      await runCommand(none, webhooks, {
        command: "test-webhook",
        appId: "a1",
      }),
    ).toEqual({ out: ["delivery d1: pending"], err: [] });
  });
});
