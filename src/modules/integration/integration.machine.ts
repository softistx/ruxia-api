import type { Verifier } from "@softistx/alxia-jwt";
import { unavailable } from "../../shared/errors";
import { unauthorized } from "./integration.errors";

// What the integration API needs to take a Clavix machine token: the audience
// of the integration resource (a token's `aud` must contain it) and a verifier
// of the tenant's access tokens (its signature, `iss`, `aud` and expiry). The
// server's is `serverMachineTokens` (src/config/machine-tokens.ts); a spec
// gives one over a local key.
export interface MachineTokens {
  audience: string;
  verifier: Verifier;
}

// Who a verified machine token is: the Clavix client and the scopes it holds.
export interface MachineIdentity {
  clientId: string;
  scopes: string;
}

// Verifies a machine token (a `client_credentials` access token, sent as
// `Bearer`). Every refusal of the token itself (bad signature, other issuer
// or audience, expired, malformed, not a machine's, bound to a DPoP key) is
// the same 401 `integration.errors.unauthorized`; Clavix's keys out of reach
// is 503 `auth.errors.unavailable`, never a 401.
export async function verifyMachine(
  tokens: MachineTokens,
  token: string,
): Promise<MachineIdentity> {
  const result = await tokens.verifier.verify(token);
  if (!result.ok) {
    throw result.reason === "keys_unavailable" ? unavailable() : unauthorized();
  }
  const { client_id: clientId, sub, scope, cnf } = result.claims;
  // Clavix gives a client-credentials token the client's own id as `sub`:
  // that is what tells a machine from a person. A token bound to a key must
  // be proved with its DPoP proof, which this path does not read.
  if (
    typeof clientId !== "string" ||
    clientId === "" ||
    sub !== clientId ||
    cnf !== undefined
  ) {
    throw unauthorized();
  }
  return { clientId, scopes: typeof scope === "string" ? scope : "" };
}
