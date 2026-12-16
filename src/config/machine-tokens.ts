import { clavix } from "@softistx/alxia-clavix";
import type { Verifier } from "@softistx/alxia-jwt";
import type { MachineTokens } from "../modules/integration/integration.machine";
import { env } from "./env";

// The Clavix machine tokens the integration API accepts: tokens of the
// tenant's issuer (`CLAVIX_ISSUER`) whose audience is the integration
// resource (`CLAVIX_INTEGRATION_AUDIENCE`). Without that audience there is
// none (null): a machine token is refused, service keys still work, and the
// boot succeeds. The verifier (and so the issuer's key set) is made at the
// first token, never at boot.
export function serverMachineTokens(
  audience = env.CLAVIX_INTEGRATION_AUDIENCE,
  issuer = Bun.env["CLAVIX_ISSUER"],
): MachineTokens | null {
  if (audience === undefined || !issuer) return null;
  let verifier: Verifier | undefined;
  return {
    audience,
    verifier: {
      verify: (token) => {
        verifier ??= clavix({ issuers: [issuer], audience });
        return verifier.verify(token);
      },
    },
  };
}
