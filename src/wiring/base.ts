import { health } from "@softistx/alxia";
import { withClavix } from "../config/clavix";
import { appMongo } from "../config/db";
import { serverMachineTokens } from "../config/machine-tokens";
import { createBase } from "../http/context";
import { verifyMachine } from "../modules/integration/integration.machine";
import { IntegrationService } from "../modules/integration/integration.service";
import { createProvisioner } from "../modules/invitations/invitations.provision";
import { memberJoiner } from "../modules/members/members.joiner";
import type { AppOptions } from "./options";
import type { AppPorts } from "./ports";

// The base app with its callers: a Clavix user (made a member on the first
// request), a service key or a machine token.
export function appBase(options: AppOptions, ports: AppPorts) {
  const { auth, clavixUsers, superAdmins, throttle, now } = ports;
  // Access is the Clavix tenant's: its users get an account and a member on
  // their first request (src/modules/invitations/invitations.provision.ts).
  const provision = createProvisioner({
    mongo: appMongo,
    auth,
    clavixUsers,
    joined: memberJoiner(appMongo),
    warn: (message) => console.warn(message),
    now,
  });
  // A service key's request: its app, within the key's own limit.
  const integrations = new IntegrationService({
    mongo: appMongo,
    limit: throttle.integrations,
    now,
  });
  const machineTokens =
    options.machineTokens === undefined
      ? serverMachineTokens()
      : options.machineTokens;
  return createBase({
    ...withClavix(options, auth, provision, superAdmins),
    integrations:
      options.integrations ?? ((bearer) => integrations.authenticate(bearer)),
    ...(machineTokens && {
      machine: {
        audience: machineTokens.audience,
        authenticate: async (token: string) =>
          integrations.authenticateMachine(
            await verifyMachine(machineTokens, token),
          ),
      },
    }),
  });
}

// /health and /ready: Mongo answers a ping within a second, and the error
// catalogue is loaded (`cataloguesLoaded`: 503 until the first load).
export function probes(cataloguesReady: () => boolean) {
  return health({
    checks: {
      mongo: async () =>
        Object.values(await appMongo.ping({ timeoutMS: 1_000 })).every(
          (result) => result.ok,
        ),
      catalogues: async () => cataloguesReady(),
    },
  });
}
