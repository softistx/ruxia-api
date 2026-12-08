import {
  type ClavixPrincipal,
  type ClavixResource,
  clavixResource,
  memoryDpopReplayStore,
} from "@softistx/alxia-clavix";
import { clavixEnv } from "@softistx/alxia-clavix/env";
import { CLAVIX_WEBHOOK_PATH } from "@softistx/alxia-clavix/webhooks";
import { redisDpopReplayStore } from "@softistx/alxia-redis";
import type { SuperAdmins } from "../auth/access";
import type { Auth } from "../auth/auth";
import { type Viewer, viewerOf } from "../auth/viewer";
import { janusIdOfSub } from "../modules/members/members.janus";
import { appMongo, databaseOf } from "./db";
import { redis } from "./redis";

// The Clavix resource server: /graphql and /media (and the routes beside them:
// the run events, the speech) read their viewer from a Clavix access token
// (DPoP-bound, sent by ruxia-ui's BFF). A bad environment stops the boot,
// naming every variable (never a value). `sub` is the account's id (the import
// keeps the janus id, or `2026-12-20-clavix-subs` re-keys it): the app's own
// account and role are read from it, and a deactivated account is
// refused (401 `inactive`). The access token carries no address, so the address and its
// proof are the janus account's; the machine client that reads them from Clavix
// is src/config/clavix-users.ts.

// When the user last authenticated at Clavix: the access token's `auth_time`
// (seconds; user tokens always carry it and a refresh keeps it). It stands for
// the session's `authenticatedAt` that the freshness checks read. Without it
// the viewer is never fresh.
export function authenticatedAtOf(principal: Pick<ClavixPrincipal, "claims">) {
  const { auth_time: authTime } = principal.claims;
  return typeof authTime === "number" ? new Date(authTime * 1000) : null;
}

// The `amr` values (RFC 8176) that show a second factor was proved at Clavix.
const SECOND_FACTOR_AMR = ["mfa", "otp", "hwk", "swk", "passkey"];

// Whether the token's `amr` shows a second factor (an admin who proved one at
// Clavix has one, with no janus factor).
export function secondFactorOf(principal: Pick<ClavixPrincipal, "claims">) {
  const { amr } = principal.claims;
  return (
    Array.isArray(amr) &&
    amr.some((value) => SECOND_FACTOR_AMR.includes(String(value)))
  );
}

// A Clavix user who could not be provisioned (an unverified address, an
// address held by another account, Clavix unreachable): signed in but a member of nothing (`role` null, so
// every member operation is 403) and able to `acceptInvitation`. The access
// token carries no address or name, so it has none (`email` is ""): the
// acceptance reads them from Clavix through the machine client.
export function provisionalViewer(
  principal: ClavixPrincipal,
  superAdmin = false,
): Viewer {
  return viewerOf(
    {
      id: principal.subject,
      email: "",
      name: "",
      hasSecondFactor: secondFactorOf(principal),
      emailVerified: false,
    },
    undefined,
    null,
    authenticatedAtOf(principal),
    superAdmin,
  );
}

// The principal's account as the API's viewer: its role read now, no janus
// session, and the token's sign-in time as `sessionAuthenticatedAt`. A missing
// account is `provisionalViewer`; a deactivated one is null (401 `inactive`).
//
// The janus account is the `sub`'s own (the import keeps a UUIDv7 id), else the
// one `members.janusId` names (2026-12-20-clavix-subs moved the records to the
// `sub` and kept the old id there). The viewer's id is always the `sub`.
export const janusIdOf = (sub: string) =>
  janusIdOfSub(databaseOf(appMongo), sub);

export function clavixViewerOf(
  auth: Pick<Auth, "accounts" | "roles">,
  janusId: (sub: string) => Promise<string | null> = janusIdOf,
  // Gives a user of the tenant who has no account (or an incomplete one) an
  // account and a member on this first request: true when it did.
  provision: (sub: string) => Promise<boolean> = async () => false,
  // The Clavix subjects that are super admins (`SUPER_ADMIN_SUBS`); nobody
  // when empty.
  superAdmins: SuperAdmins = () => false,
) {
  // A provisioning that cannot run (Clavix down) leaves the viewer as it was
  // and is tried again on the next request.
  const provisioned = async (sub: string) => {
    try {
      return await provision(sub);
    } catch (error) {
      console.warn("clavix provisioning failed", error);
      return false;
    }
  };
  return async (principal: ClavixPrincipal): Promise<Viewer | null> => {
    // Temporary: alxia-clavix has no require-bound option yet
    // A token without a DPoP key (`cnf.jkt`) is refused: the API serves only
    // sender-constrained tokens.
    const bound = principal.claims["cnf"] as { jkt?: unknown } | undefined;
    if (typeof bound?.jkt !== "string" || bound.jkt === "") return null;
    const sub = principal.subject;
    let user = await auth.accounts.findUser(sub);
    if (!user) {
      const old = await janusId(sub);
      user = old === null ? null : await auth.accounts.findUser(old);
    }
    if (!user && (await provisioned(sub))) {
      user = await auth.accounts.findUser(sub);
    }
    if (!user) return provisionalViewer(principal, superAdmins(sub));
    if (user.active === false) return null;
    let role = await auth.roles.roleOf(user.id);
    // The account of this `sub` with no role: a leftover of a half-made
    // provisioning is completed.
    if (role === null && user.id === sub && (await provisioned(sub))) {
      role = await auth.roles.roleOf(user.id);
    }
    return viewerOf(
      {
        ...user,
        id: sub,
        emailVerified: user.emailVerified,
        hasSecondFactor: user.hasSecondFactor || secondFactorOf(principal),
      },
      undefined,
      role,
      authenticatedAtOf(principal),
      superAdmins(sub),
    );
  };
}

// Every route that carries a Clavix viewer: the API's only entry points beside
// the probes.
export const clavixRoutes = (request: Request) => {
  const { pathname } = new URL(request.url);
  // The webhook is Clavix's own call, signed (Standard Webhooks), carrying no
  // access token.
  return !["/health", "/ready", CLAVIX_WEBHOOK_PATH].includes(pathname);
};

export function clavixViewer(
  auth: Pick<Auth, "accounts" | "roles">,
  provision?: (sub: string) => Promise<boolean>,
  superAdmins?: SuperAdmins,
) {
  const settings = clavixEnv({ resource: true });
  return clavixResource<Viewer>({
    issuer: settings.issuer,
    audience: settings.audience,
    origin: settings.origin,
    scope: settings.scope,
    // Shared by every instance; the in-process store only without Redis (development).
    replay: redis
      ? redisDpopReplayStore(redis.client, { name: "ruxia:dpop" })
      : memoryDpopReplayStore(),
    carries: clavixRoutes,
    viewerOf: clavixViewerOf(auth, janusIdOf, provision, superAdmins),
    onError: (error) => console.error("clavix viewer failed", error),
  });
}

// The options of the base app with the viewer of every route Clavix's: the API
// takes no other token. A spec's own `resolveViewer` or `clavix` replaces it.
export function withClavix<
  T extends { clavix?: ClavixResource<Viewer>; resolveViewer?: unknown },
>(
  options: T,
  auth: Pick<Auth, "accounts" | "roles">,
  provision?: (sub: string) => Promise<boolean>,
  superAdmins?: SuperAdmins,
): T {
  const clavix =
    options.clavix ??
    (options.resolveViewer
      ? undefined
      : clavixViewer(auth, provision, superAdmins));
  return clavix ? { ...options, clavix } : options;
}
