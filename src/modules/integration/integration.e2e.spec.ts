import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { countingThrottle } from "~/throttle";
import { appMongo } from "../../config/db";
import { AUDITED_MUTATIONS } from "../admin/admin.rules";
import { resolvers } from "../index";
import { hashSecret } from "./integration.keys";

const CALLER = graphql(`
  query IntegrationCallerRead($namespace: String) {
    integrationCaller(namespace: $namespace) {
      appId appName keyId scopes namespace
    }
  }
`);

const MEMBER_QUERY = graphql(`
  query IntegrationMemberOnly { activeCall { id } }
`);

const CREATE_APP = graphql(`
  mutation IntegrationCreateApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) {
      id name scopes status
    }
  }
`);

const SET_STATUS = graphql(`
  mutation IntegrationSetStatus($id: ID!, $status: IntegrationStatus!) {
    setIntegrationAppStatus(id: $id, status: $status) { id status }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationCreateKey($appId: ID!, $scopes: [IntegrationScope!]) {
    createIntegrationKey(appId: $appId, scopes: $scopes) {
      key
      integrationKey { id keyId appId scopes lastUsedAt revokedAt }
    }
  }
`);

const REVOKE_KEY = graphql(`
  mutation IntegrationRevokeKey($id: ID!) {
    revokeIntegrationKey(id: $id) { id revokedAt }
  }
`);

const LIST_KEYS = graphql(`
  query IntegrationKeysRead($appId: ID!) {
    integrationKeys(appId: $appId) { id keyId revokedAt }
  }
`);

const LIST_APPS = graphql(`
  query IntegrationAppsRead { integrationApps { id name } }
`);

const clean = async () => {
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

// An administrator makes an app and a key through /graphql.
async function issue(
  kit: ReturnType<typeof authApp>,
  name: string,
  scopes: ("calls" | "messages")[] = ["calls", "messages"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, {
      variables: {
        name,
        scopes,
      },
    })
  ).data?.createIntegrationApp;
  const made = (
    await zoe.query(CREATE_KEY, { variables: { appId: app?.id as string } })
  ).data?.createIntegrationKey;
  return {
    zoe,
    app: app as NonNullable<typeof app>,
    key: made?.key as string,
    record: made?.integrationKey as NonNullable<typeof made>["integrationKey"],
  };
}

describe("service keys over /graphql", () => {
  test("a key resolves to its integration caller; only the hash is stored", async () => {
    const kit = authApp();
    const { key, record, app } = await issue(kit, "consumer-a");
    expect(key).toMatch(/^rx_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    const caller = await kit
      .client(key)
      .query(CALLER, { variables: { namespace: "tenant-1.v2" } });
    expect(caller.data?.integrationCaller).toMatchObject({
      appId: app.id,
      appName: "consumer-a",
      keyId: record.keyId,
      namespace: "tenant-1.v2",
    });
    const stored = await appMongo.db.integrationKeys.raw.findOne({
      keyId: record.keyId,
    });
    const secret = key.slice(`rx_${record.keyId}_`.length);
    expect(stored?.secretHash).toBe(hashSecret(secret));
    expect(JSON.stringify(stored)).not.toContain(secret);
  });

  test("unknown, malformed, revoked and disabled keys get one generic 401", async () => {
    const kit = authApp();
    const { key, record, app, zoe } = await issue(kit, "consumer-a");
    const wrongSecret = `${key.slice(0, -4)}AAAA`;
    for (const bad of [
      "rx_nope",
      `rx_${"0".repeat(16)}_${"a".repeat(43)}`,
      wrongSecret,
    ]) {
      expect(codeOf(await kit.client(bad).query(CALLER))).toBe(
        "integration.errors.unauthorized",
      );
    }
    expect(
      (await kit.client(key).query(CALLER)).data?.integrationCaller.keyId,
    ).toBe(record.keyId);

    await zoe.query(SET_STATUS, {
      variables: { id: app.id, status: "disabled" },
    });
    expect(codeOf(await kit.client(key).query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
    await zoe.query(SET_STATUS, {
      variables: { id: app.id, status: "active" },
    });
    expect(
      (await kit.client(key).query(CALLER)).data?.integrationCaller.keyId,
    ).toBe(record.keyId);

    const revoked = await zoe.query(REVOKE_KEY, {
      variables: { id: record.id },
    });
    expect(revoked.data?.revokeIntegrationKey.revokedAt).not.toBeNull();
    expect(codeOf(await kit.client(key).query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
  });

  test("an invalid namespace is refused", async () => {
    const kit = authApp();
    const { key } = await issue(kit, "consumer-a");
    for (const namespace of ["", "a b", "x".repeat(65)]) {
      expect(
        codeOf(
          await kit.client(key).query(CALLER, { variables: { namespace } }),
        ),
      ).toBe("integration.errors.invalid-namespace");
    }
  });

  test("members and integration callers never cross", async () => {
    const kit = authApp();
    const { key } = await issue(kit, "consumer-a");
    const ada = kit.client((await signedInAccount(kit)).token);
    expect(codeOf(await ada.query(CALLER))).toBe("auth.errors.forbidden");
    expect(codeOf(await kit.client().query(CALLER))).toBe(
      "auth.errors.unauthenticated",
    );
    const service = kit.client(key);
    expect(codeOf(await service.query(MEMBER_QUERY))).toBe(
      "auth.errors.forbidden",
    );
    expect(codeOf(await service.query(LIST_APPS))).toBe(
      "auth.errors.forbidden",
    );
    expect(
      codeOf(
        await service.query(CREATE_APP, {
          variables: { name: "x", scopes: ["calls"] },
        }),
      ),
    ).toBe("auth.errors.forbidden");
  });

  test("a key never reaches the administrators' operations; a member neither", async () => {
    const kit = authApp();
    const ada = kit.client(
      (await signedInAccount(kit, { role: "member" })).token,
    );
    expect(codeOf(await ada.query(LIST_APPS))).toBe("auth.errors.forbidden");
  });

  test("a key holds a subset of its app's scopes", async () => {
    const kit = authApp();
    const { app, zoe } = await issue(kit, "consumer-a", ["calls"]);
    const made = await zoe.query(CREATE_KEY, {
      variables: { appId: app.id, scopes: ["messages"] },
    });
    expect(codeOf(made)).toBe("integration.errors.scopes-not-allowed");
    const narrow = await zoe.query(CREATE_KEY, {
      variables: { appId: app.id, scopes: ["calls"] },
    });
    expect(narrow.data?.createIntegrationKey.integrationKey.scopes).toEqual([
      "calls",
    ]);
  });

  test("an app name is unique; an unknown app or key is 404", async () => {
    const kit = authApp();
    const { zoe } = await issue(kit, "consumer-a");
    expect(
      codeOf(
        await zoe.query(CREATE_APP, {
          variables: { name: "consumer-a", scopes: ["calls"] },
        }),
      ),
    ).toBe("integration.errors.name-taken");
    expect(
      codeOf(
        await zoe.query(CREATE_KEY, {
          variables: { appId: "000000000000000000000000" },
        }),
      ),
    ).toBe("integration.errors.app-not-found");
    expect(
      codeOf(
        await zoe.query(REVOKE_KEY, {
          variables: { id: "000000000000000000000000" },
        }),
      ),
    ).toBe("integration.errors.key-not-found");
  });

  test("two apps are isolated: each key resolves to its own app", async () => {
    const kit = authApp();
    const a = await issue(kit, "consumer-a");
    const b = await issue(kit, "consumer-b");
    const asA = await kit
      .client(a.key)
      .query(CALLER, { variables: { namespace: "n" } });
    const asB = await kit
      .client(b.key)
      .query(CALLER, { variables: { namespace: "n" } });
    expect(asA.data?.integrationCaller.appId).toBe(a.app.id);
    expect(asB.data?.integrationCaller.appId).toBe(b.app.id);
    expect(a.app.id).not.toBe(b.app.id);
    const keys = await a.zoe.query(LIST_KEYS, {
      variables: { appId: a.app.id },
    });
    expect(keys.data?.integrationKeys.map((k) => k.keyId)).toEqual([
      a.record.keyId,
    ]);
  });

  test("lastUsedAt is written at most once a minute", async () => {
    const kit = authApp();
    const { key, record } = await issue(kit, "consumer-a");
    const client = kit.client(key);
    await client.query(CALLER);
    const first = await appMongo.db.integrationKeys.raw.findOne({
      keyId: record.keyId,
    });
    expect(first?.lastUsedAt).toBeInstanceOf(Date);
    await client.query(CALLER);
    const second = await appMongo.db.integrationKeys.raw.findOne({
      keyId: record.keyId,
    });
    expect(second?.lastUsedAt).toEqual(first?.lastUsedAt as Date);
  });

  test("a key past its limit gets 429, counted once the key is proved", async () => {
    const throttle = countingThrottle({ after: 1 });
    const kit = authApp(throttle);
    const { key } = await issue(kit, "consumer-a");
    expect(codeOf(await kit.client("rx_nope").query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
    expect(codeOf(await kit.client(key).query(CALLER))).toBeUndefined();
    expect(codeOf(await kit.client(key).query(CALLER))).toBe(
      "integration.errors.too-many-requests",
    );
  });

  test("the administrators' changes are audited, and the list is theirs", async () => {
    const kit = authApp();
    const { zoe } = await issue(kit, "consumer-a");
    expect((await zoe.query(LIST_APPS)).data?.integrationApps).toHaveLength(1);
    const rows = await appMongo.db.auditLog.raw
      .find({ action: { $regex: /^(create|revoke|set)Integration/ } })
      .toArray();
    expect(rows.map((r) => r.action).sort()).toEqual([
      "createIntegrationApp",
      "createIntegrationKey",
    ]);
    for (const name of [
      "createIntegrationApp",
      "createIntegrationKey",
      "revokeIntegrationKey",
      "setIntegrationAppStatus",
    ]) {
      expect(name in AUDITED_MUTATIONS).toBe(true);
    }
    expect(resolvers).toBeDefined();
  });
});
