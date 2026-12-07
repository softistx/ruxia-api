import { describe, expect, test } from "bun:test";
import type { ClavixPrincipal } from "@softistx/alxia-clavix";
import {
  authenticatedAtOf,
  clavixRoutes,
  clavixViewerOf,
  provisionalViewer,
  secondFactorOf,
} from "./clavix";

const principal = (
  claims: Record<string, unknown>,
  subject = "01990000-0000-7000-8000-000000000001",
) =>
  // A token bound to a DPoP key, as the BFF's always are.
  ({
    subject,
    claims: { cnf: { jkt: "thumbprint" }, ...claims },
  }) as unknown as ClavixPrincipal;

describe("claims", () => {
  test("auth_time is the authentication instant", () => {
    expect(authenticatedAtOf(principal({ auth_time: 1700000000 }))).toEqual(
      new Date(1700000000 * 1000),
    );
    expect(authenticatedAtOf(principal({}))).toBeNull();
  });

  test("amr with otp, mfa, hwk or passkey is a second factor", () => {
    for (const value of ["otp", "mfa", "hwk", "passkey"]) {
      expect(secondFactorOf(principal({ amr: ["pwd", value] }))).toBe(true);
    }
    expect(secondFactorOf(principal({ amr: ["pwd"] }))).toBe(false);
    expect(secondFactorOf(principal({}))).toBe(false);
  });

  test("health routes stay open", () => {
    expect(clavixRoutes(new Request("https://x.test/health"))).toBe(false);
    expect(clavixRoutes(new Request("https://x.test/graphql"))).toBe(true);
  });

  test("the signed webhook carries no access token", () => {
    expect(clavixRoutes(new Request("https://x.test/webhooks/clavix"))).toBe(
      false,
    );
  });
});

describe("provisionalViewer", () => {
  test("an account-less user is signed in, a member of nothing, with no address", () => {
    expect(
      provisionalViewer(principal({ amr: ["pwd"] }, "sub-1")),
    ).toMatchObject({
      id: "sub-1",
      email: "",
      role: null,
      emailVerified: false,
    });
  });
});

const account = (over: Record<string, unknown> = {}) => ({
  id: "u1",
  email: "a@ruxia.example",
  name: "A",
  active: true,
  emailVerified: true,
  hasSecondFactor: false,
  locale: "fr",
  ...over,
});

const auth = (users: Record<string, ReturnType<typeof account>>) =>
  ({
    accounts: { findUser: async (id: string) => users[id] ?? null },
    roles: { roleOf: async () => "admin" },
  }) as never;

describe("clavixViewerOf", () => {
  test("builds the viewer from the token and the account", async () => {
    const sub = "u1";
    const viewer = await clavixViewerOf(
      auth({ [sub]: account() }),
      async () => null,
    )(principal({ amr: ["pwd", "otp"], auth_time: 1700000000 }, sub));
    expect(viewer?.id).toBe(sub);
    expect(viewer?.email).toBe("a@ruxia.example");
    expect(viewer?.role).toBe("admin");
    expect(viewer?.hasSecondFactor).toBe(true);
    expect(viewer?.emailVerified).toBe(true);
    expect(viewer?.sessionAuthenticatedAt).toEqual(new Date(1700000000 * 1000));
  });

  test("a deactivated account is refused", async () => {
    const of = clavixViewerOf(
      auth({ gone: account({ id: "gone", active: false }) }),
      async () => null,
    );
    expect(await of(principal({}, "gone"))).toBeNull();
  });

  test("a token with no DPoP binding is refused, for a member and for a new user", async () => {
    const of = clavixViewerOf(
      auth({ u1: account({ id: "u1" }) }),
      async () => null,
    );
    for (const cnf of [undefined, {}, { jkt: "" }, { jkt: 7 }]) {
      expect(await of(principal({ cnf }, "u1"))).toBeNull();
      expect(await of(principal({ cnf }, "new"))).toBeNull();
    }
  });

  test("no account is the provisional viewer, whatever the token holds", async () => {
    const of = clavixViewerOf(auth({}), async () => null);
    expect((await of(principal({}, "new")))?.role).toBeNull();
  });

  test("a user with no account is provisioned, then read as the member", async () => {
    const users: Record<string, ReturnType<typeof account>> = {};
    const roles: Record<string, string> = {};
    const calls: string[] = [];
    const of = clavixViewerOf(
      {
        accounts: { findUser: async (id: string) => users[id] ?? null },
        roles: { roleOf: async (id: string) => roles[id] ?? null },
      } as never,
      async () => null,
      async (sub) => {
        calls.push(sub);
        users[sub] = account({ id: sub });
        roles[sub] = "member";
        return true;
      },
    );
    const viewer = await of(principal({}, "fresh"));
    expect(calls).toEqual(["fresh"]);
    expect(viewer).toMatchObject({ id: "fresh", role: "member" });
  });

  test("a provisioning that fails or refuses leaves the provisional viewer", async () => {
    for (const provision of [
      async () => false,
      async () => {
        throw new Error("clavix down");
      },
    ]) {
      const viewer = await clavixViewerOf(
        auth({}),
        async () => null,
        provision,
      )(principal({}, "new"));
      expect(viewer).toMatchObject({ id: "new", role: null });
    }
  });

  test("a re-keyed sub finds the janus account by its old id", async () => {
    const viewer = await clavixViewerOf(
      auth({ old: account({ id: "old" }) }),
      async (sub) => (sub === "new" ? "old" : null),
    )(principal({}, "new"));
    expect(viewer?.id).toBe("new");
  });
});
