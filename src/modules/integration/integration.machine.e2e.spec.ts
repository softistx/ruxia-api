import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createJwt, type JwtClaims } from "@softistx/alxia-jwt";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { countingThrottle } from "~/throttle";
import { appMongo } from "../../config/db";
import { AUDITED_MUTATIONS } from "../admin/admin.rules";

const CALLER = graphql(`
  query IntegrationMachineCaller {
    integrationCaller { appId appName keyId scopes }
  }
`);

const CREATE_APP = graphql(`
  mutation IntegrationMachineCreateApp($name: String!, $scopes: [IntegrationScope!]!) {
    createIntegrationApp(name: $name, scopes: $scopes) { id clavixClientId }
  }
`);

const CREATE_KEY = graphql(`
  mutation IntegrationMachineCreateKey($appId: ID!) {
    createIntegrationKey(appId: $appId) { key }
  }
`);

const SET_CLIENT = graphql(`
  mutation IntegrationMachineSetClient($id: ID!, $clientId: String) {
    setIntegrationAppClavixClient(id: $id, clientId: $clientId) {
      id clavixClientId
    }
  }
`);

const SET_STATUS = graphql(`
  mutation IntegrationMachineSetStatus($id: ID!, $status: IntegrationStatus!) {
    setIntegrationAppStatus(id: $id, status: $status) { id status }
  }
`);

const issuer = "https://clavix.spec.test";
const audience = "https://ruxia.spec.test/integration";

const pair = (await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const jwt = createJwt({
  algorithm: "ES256",
  privateKey: pair.privateKey,
  publicKey: pair.publicKey,
  issuer,
  audience,
  expiresIn: 300,
});
const other = createJwt({
  algorithm: "ES256",
  privateKey: pair.privateKey,
  publicKey: pair.publicKey,
  issuer,
  audience: "https://ruxia.spec.test/api",
  expiresIn: 300,
});
const tokens = { audience, verifier: jwt };

const machineToken = (
  clientId: string,
  claims: JwtClaims = {},
  signer = jwt,
  options?: { expiresIn?: number },
) =>
  signer.sign(
    {
      sub: clientId,
      client_id: clientId,
      scope: "integration:calls integration:messages",
      jti: crypto.randomUUID(),
      ...claims,
    },
    options,
  );

const clean = async () => {
  await appMongo.db.integrationKeys.raw.deleteMany({});
  await appMongo.db.integrationApps.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
};
beforeEach(clean);
afterAll(clean);

async function linked(
  kit: ReturnType<typeof authApp>,
  clientId: string | null = "client-a",
  scopes: ("calls" | "messages")[] = ["calls", "messages"],
) {
  const zoe = kit.client((await signedInAccount(kit, { role: "admin" })).token);
  const app = (
    await zoe.query(CREATE_APP, { variables: { name: "consumer-a", scopes } })
  ).data?.createIntegrationApp as { id: string };
  if (clientId !== null) {
    await zoe.query(SET_CLIENT, { variables: { id: app.id, clientId } });
  }
  return { zoe, app };
}

describe("Clavix machine tokens over /graphql", () => {
  test("a valid token resolves to the linked app, keyed clavix:<client>", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    const { app } = await linked(kit);
    const caller = await kit
      .client(await machineToken("client-a"))
      .query(CALLER);
    expect(caller.data?.integrationCaller).toMatchObject({
      appId: app.id,
      appName: "consumer-a",
      keyId: "clavix:client-a",
    });
    expect([...(caller.data?.integrationCaller.scopes ?? [])].sort()).toEqual([
      "calls",
      "messages",
    ]);
  });

  test("the scopes are those of the token, within the app's", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    await linked(kit, "client-a", ["calls"]);
    const caller = await kit
      .client(await machineToken("client-a"))
      .query(CALLER);
    expect(caller.data?.integrationCaller.scopes).toEqual(["calls"]);
  });

  test("a token with no integration scope is refused 403", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    await linked(kit);
    for (const scope of ["", "openid", "integration:other"]) {
      const token = await machineToken("client-a", { scope });
      expect(codeOf(await kit.client(token).query(CALLER))).toBe(
        "integration.errors.scope-denied",
      );
    }
  });

  test("an unknown client, an unlinked app and a disabled app are refused 401", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    const { zoe, app } = await linked(kit);
    expect(
      codeOf(
        await kit.client(await machineToken("client-z")).query(CALLER),
      ),
    ).toBe("integration.errors.unauthorized");
    const token = await machineToken("client-a");
    await zoe.query(SET_STATUS, {
      variables: { id: app.id, status: "disabled" },
    });
    expect(codeOf(await kit.client(token).query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
    await zoe.query(SET_STATUS, {
      variables: { id: app.id, status: "active" },
    });
    expect(codeOf(await kit.client(token).query(CALLER))).toBeUndefined();
    await zoe.query(SET_CLIENT, {
      variables: { id: app.id, clientId: null },
    });
    expect(codeOf(await kit.client(token).query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
  });

  test("an expired token, a bad signature and a bound token are refused 401", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    await linked(kit);
    const expired = await machineToken("client-a", {}, jwt, {
      expiresIn: -60,
    });
    const good = await machineToken("client-a");
    const tampered = `${good.slice(0, -4)}AAAA`;
    const bound = await machineToken("client-a", { cnf: { jkt: "x" } });
    const person = await machineToken("client-a", { sub: "user-1" });
    for (const token of [expired, tampered, bound, person]) {
      expect(codeOf(await kit.client(token).query(CALLER))).toBe(
        "integration.errors.unauthorized",
      );
    }
  });

  test("a token of another audience is not a machine token and gets no access", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    await linked(kit);
    const token = await machineToken("client-a", {}, other);
    const code = codeOf(await kit.client(token).query(CALLER));
    expect(code).toBeDefined();
    expect(code).not.toBe("integration.errors.scope-denied");
  });

  test("a token of the right audience from another issuer is refused 401", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    await linked(kit);
    const foreign = createJwt({
      algorithm: "ES256",
      privateKey: pair.privateKey,
      publicKey: pair.publicKey,
      issuer: "https://elsewhere.test",
      audience,
      expiresIn: 300,
    });
    const token = await machineToken("client-a", {}, foreign);
    expect(codeOf(await kit.client(token).query(CALLER))).toBe(
      "integration.errors.unauthorized",
    );
  });

  test("a service key keeps working beside machine tokens", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    const { zoe, app } = await linked(kit);
    const key = (
      await zoe.query(CREATE_KEY, { variables: { appId: app.id } })
    ).data?.createIntegrationKey.key as string;
    const caller = await kit.client(key).query(CALLER);
    expect(caller.data?.integrationCaller.appName).toBe("consumer-a");
    expect(caller.data?.integrationCaller.keyId).not.toStartWith("clavix:");
  });

  test("a machine token counts against the app's rate limit", async () => {
    const throttle = countingThrottle({ after: 1 });
    const kit = authApp(throttle, { machineTokens: tokens });
    await linked(kit);
    const token = await machineToken("client-a");
    expect(codeOf(await kit.client(token).query(CALLER))).toBeUndefined();
    expect(codeOf(await kit.client(token).query(CALLER))).toBe(
      "integration.errors.too-many-requests",
    );
  });

  test("without an audience machine tokens are refused, keys still work", async () => {
    const kit = authApp();
    const { zoe, app } = await linked(kit);
    const token = await machineToken("client-a");
    expect(codeOf(await kit.client(token).query(CALLER))).toBeDefined();
    const key = (
      await zoe.query(CREATE_KEY, { variables: { appId: app.id } })
    ).data?.createIntegrationKey.key as string;
    expect(codeOf(await kit.client(key).query(CALLER))).toBeUndefined();
  });
});

describe("setIntegrationAppClavixClient", () => {
  test("links, trims, clears; a client speaks for one app only", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    const { zoe, app } = await linked(kit, null);
    const set = await zoe.query(SET_CLIENT, {
      variables: { id: app.id, clientId: "  client-a  " },
    });
    expect(set.data?.setIntegrationAppClavixClient.clavixClientId).toBe(
      "client-a",
    );
    const second = (
      await zoe.query(CREATE_APP, {
        variables: { name: "consumer-b", scopes: ["calls"] },
      })
    ).data?.createIntegrationApp as { id: string };
    expect(
      codeOf(
        await zoe.query(SET_CLIENT, {
          variables: { id: second.id, clientId: "client-a" },
        }),
      ),
    ).toBe("integration.errors.client-taken");
    for (const clientId of ["", "a b"]) {
      expect(
        codeOf(
          await zoe.query(SET_CLIENT, {
            variables: { id: second.id, clientId },
          }),
        ),
      ).toBe("integration.errors.invalid-client-id");
    }
    // Past 200 characters the schema's own constraint answers first.
    expect(
      codeOf(
        await zoe.query(SET_CLIENT, {
          variables: { id: second.id, clientId: "x".repeat(201) },
        }),
      ),
    ).toBe("validation.errors.invalid-input");
    const cleared = await zoe.query(SET_CLIENT, {
      variables: { id: app.id, clientId: null },
    });
    expect(
      cleared.data?.setIntegrationAppClavixClient.clavixClientId,
    ).toBeNull();
    expect("setIntegrationAppClavixClient" in AUDITED_MUTATIONS).toBe(true);
  });

  test("only an administrator may link a client", async () => {
    const kit = authApp(undefined, { machineTokens: tokens });
    const { app } = await linked(kit, null);
    const ada = kit.client((await signedInAccount(kit)).token);
    expect(
      codeOf(
        await ada.query(SET_CLIENT, {
          variables: { id: app.id, clientId: "client-a" },
        }),
      ),
    ).toBe("auth.errors.forbidden");
  });
});
