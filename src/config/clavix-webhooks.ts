import { clavixEnv } from "@softistx/alxia-clavix/env";
import {
  type ClavixWebhooks,
  clavixWebhooks,
  memoryDedupeStore,
} from "@softistx/alxia-clavix/webhooks";
import { redisWebhookDedupeStore } from "@softistx/alxia-redis";
import type { ClavixProfiles } from "./clavix-profiles";
import { redis } from "./redis";

// The route when no secret is configured: 503, never a skipped delivery.
export const noClavixWebhooks: ClavixWebhooks = {
  handler: async () => new Response(null, { status: 503 }),
  receive: async () => 503,
};

// What the webhook uses: the live profiles, whose cache it clears, and whether
// a live member has the `sub`. It copies nothing.
export interface ClavixWebhookPorts {
  profiles: Pick<ClavixProfiles, "forget">;
  // Whether a live member has this `sub`.
  isMember: (sub: string) => Promise<boolean>;
}

// Clavix's signed events (POST /webhooks/clavix, Standard Webhooks): when a
// member changes their name or picture there, the cached profile is cleared
// (the event carries identifiers only), so the next read is fresh. Nothing is
// copied or stored. Idempotent, so a redelivery is harmless. Without `CLAVIX_WEBHOOK_SECRET_FILE` the
// route answers 503 (`noClavixWebhooks`): Clavix retries. The signing secret is the mounted file, never an
// environment value.
export function serverClavixWebhooks(
  ports: ClavixWebhookPorts,
  secretFile = clavixEnv().webhookSecretFile,
): ClavixWebhooks {
  if (secretFile === undefined) return noClavixWebhooks;
  return clavixWebhooksOf(ports, {
    secretFile,
    dedupe: redis
      ? redisWebhookDedupeStore(redis.client, { name: "clavix-webhooks" })
      : memoryDedupeStore(),
  });
}

export function clavixWebhooksOf(
  ports: ClavixWebhookPorts,
  options: Pick<
    NonNullable<Parameters<typeof clavixWebhooks>[0]>,
    "dedupe" | "secret" | "secretFile"
  >,
) {
  const refresh = async ({ event }: { event: { sub: string } }) => {
    await ports.profiles.forget(event.sub);
  };
  return clavixWebhooks({
    ...options,
    resolve: async (sub) => ((await ports.isMember(sub)) ? { id: sub } : null),
    on: {
      "user.profileUpdated": refresh,
      "user.avatarChanged": refresh,
      "user.avatarRemoved": refresh,
    },
    onLog: (message) => console.warn("clavix webhook:", message),
  });
}
