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
  // The profile Clavix keeps, null when unset. `picture` is an absolute URL
  // that only this server reads, never the browser (the UI proxies it).
  givenName: string | null;
  familyName: string | null;
  locale: string | null;
  picture: string | null;
}

// The port `acceptInvitation` reads: null when the tenant has no such user.
export interface ClavixUsers {
  user(sub: string): Promise<ClavixUser | null>;
}

// For a spec that has no Clavix: knows nothing.
export const noClavixUsers: ClavixUsers = { user: async () => null };

const TIMED_OUT = Symbol("clavix machine timed out");

function withTimeout<T>(call: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(TIMED_OUT), ms);
  });
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

// The machine client (`CLAVIX_MACHINE_CLIENT_ID`, the secret in the file
// `CLAVIX_MACHINE_SECRET_FILE`, scope `clavix:users.read`), read at its first
// use, each read bounded to `timeoutMs` (5 s): without it, or past it, the API still boots and `acceptInvitation` answers 503
// `auth.errors.unavailable`.
export function serverClavixUsers(timeoutMs = 5000): ClavixUsers {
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
        // A hung Clavix must not hold the acceptance queue of this `sub`.
        found = await withTimeout(machine.user({ id: sub }), timeoutMs);
      } catch (error) {
        if (error instanceof ClavixMachineError || error === TIMED_OUT) {
          throw fail("auth.errors.unavailable", { status: 503 });
        }
        throw error;
      }
      return found?.active
        ? {
            email: found.email,
            emailVerified: found.emailVerified,
            name: found.name,
            givenName: found.givenName,
            familyName: found.familyName,
            locale: found.locale,
            picture: found.picture,
          }
        : null;
    },
  };
}
