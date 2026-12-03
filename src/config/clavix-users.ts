import { clavixEnv } from "@softistx/alxia-clavix/env";
import {
  CLAVIX_USERS_READ_SCOPE,
  ClavixMachineError,
  clavixMachine,
} from "@softistx/alxia-clavix/machine";
import { fail } from "../shared/errors";

// What Clavix says of a user. The access token carries only `sub`, scopes,
// roles and `acr`/`amr`/`auth_time`, so the address, its proof and the name are
// read from Clavix itself, with the API's machine client: nothing the BFF sends
// is believed.
export interface ClavixUser {
  email: string;
  emailVerified: boolean;
  name: string | null;
}

// The port `acceptInvitation` reads: null when the tenant has no such user.
export interface ClavixUsers {
  user(sub: string): Promise<ClavixUser | null>;
}

// For a spec that has no Clavix: knows nothing.
export const noClavixUsers: ClavixUsers = { user: async () => null };

// The machine client (`CLAVIX_MACHINE_CLIENT_ID`, the secret in the file
// `CLAVIX_MACHINE_SECRET_FILE`, scope `clavix:users.read`), read at its first
// use: without it the API still boots and `acceptInvitation` answers 503
// `auth.errors.unavailable`.
export function serverClavixUsers(): ClavixUsers {
  let machine: ReturnType<typeof clavixMachine.fromEnv> | undefined;
  return {
    async user(sub) {
      try {
        machine ??= clavixMachine.fromEnv(clavixEnv({ resource: true }), {
          scope: CLAVIX_USERS_READ_SCOPE,
        });
      } catch {
        throw fail("auth.errors.unavailable", { status: 503 });
      }
      let found: Awaited<ReturnType<typeof machine.user>>;
      try {
        found = await machine.user({ id: sub });
      } catch (error) {
        if (error instanceof ClavixMachineError) {
          throw fail("auth.errors.unavailable", { status: 503 });
        }
        throw error;
      }
      return found?.active
        ? {
            email: found.email,
            emailVerified: found.emailVerified,
            name: found.name,
          }
        : null;
    },
  };
}
