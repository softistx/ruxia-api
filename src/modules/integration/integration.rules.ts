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
