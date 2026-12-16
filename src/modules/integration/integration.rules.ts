import { type IntegrationScope, integrationScopes } from "./integration.model";

// A namespace is a free string of 1 to 64 characters. It is the integration
// app's own partition of its records, never a ruxia tenant.
export const NAMESPACE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export const isNamespace = (value: string) => NAMESPACE_PATTERN.test(value);

// Whether `granted` holds every scope of `wanted`.
export const holdsScopes = (
  granted: readonly IntegrationScope[],
  wanted: readonly IntegrationScope[],
) => wanted.every((scope) => granted.includes(scope));

// The scopes without repeats, in the order of `integrationScopes`.
export const normalScopes = (scopes: readonly IntegrationScope[]) =>
  integrationScopes.filter((scope) => scopes.includes(scope));

// The key as the client sends it: `rx_<keyId>_<secret>` (the secret is
// base64url, so it may hold `_` and `-`; the key id is hex, so the first
// separator after it is unambiguous).
const KEY_PATTERN = /^rx_([0-9a-f]{16})_([A-Za-z0-9_-]{43,128})$/;

export function parseKey(key: string) {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  return { keyId: match[1] as string, secret: match[2] as string };
}

// The bearer of a request when it is a service key (`Bearer rx_…`): the
// whole `rx_…` string, whether or not it parses, so a malformed one is
// refused as unknown and never handed to Clavix. Null for any other
// authorization.
export function serviceBearer(authorization: string | null) {
  if (authorization === null) return null;
  const match = /^Bearer\s+(rx_\S*)$/i.exec(authorization.trim());
  return match ? (match[1] as string) : null;
}

// The scope of a machine token that stands for an app scope: `integration:`
// and the scope's name (`integration:calls`).
export const MACHINE_SCOPE_PREFIX = "integration:";

// The integration scopes a token's `scope` claim (space separated) holds.
export function machineScopes(scope: string): IntegrationScope[] {
  const held = scope.split(/\s+/);
  return integrationScopes.filter((name) =>
    held.includes(`${MACHINE_SCOPE_PREFIX}${name}`),
  );
}

// A Clavix client id as an admin links it: 1 to 200 characters, no space.
export const isClientId = (value: string) => /^\S{1,200}$/.test(value);

// The audience claim of a token, read without checking anything, only to
// tell the tokens of the integration resource from the others. A token that
// is not a JWT has none.
export function unverifiedAudience(token: string): string[] {
  const payload = token.split(".")[1];
  if (payload === undefined) return [];
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const aud = (claims as { aud?: unknown } | null)?.aud;
    if (typeof aud === "string") return [aud];
    return Array.isArray(aud)
      ? aud.filter((one): one is string => typeof one === "string")
      : [];
  } catch {
    return [];
  }
}

// The bearer of a request when it is an access token meant for the
// integration resource (`Bearer <jwt>` naming `audience`): the token. Null
// for a service key, another scheme (a member's DPoP token) or a token for
// another audience, which are not this path's. Nothing is trusted yet: the
// token is verified afterwards.
export function machineBearer(authorization: string | null, audience: string) {
  if (authorization === null) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  const token = match?.[1];
  if (token === undefined || token.startsWith("rx_")) return null;
  return unverifiedAudience(token).includes(audience) ? token : null;
}
