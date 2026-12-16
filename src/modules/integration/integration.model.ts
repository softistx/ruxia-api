import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";

// What an integration app may be allowed to do, and what a key may carry (a
// subset of its app's scopes).
export const integrationScopes = ["calls", "messages"] as const;
export type IntegrationScope = (typeof integrationScopes)[number];

export const integrationStatuses = ["active", "disabled"] as const;
export type IntegrationStatus = (typeof integrationStatuses)[number];

// A consumer app that reaches ruxia with a service key instead of a member's
// sign-in. It is no ruxia tenant and no member: it owns records in namespaces
// of its own (see `integration.rules.ts`). The operator creates it
// (`bun run integration:create-app`) or an administrator does.
export const integrationApps = defineCollection({
  name: "integrationApps",
  schema: z.object({
    _id: id(),
    name: z.string().min(1).max(80),
    scopes: z.array(z.enum(integrationScopes)).min(1),
    status: z.enum(integrationStatuses).default("active"),
    // How many days a conversation is kept after its last message (or its
    // creation) before it is deleted; null keeps it until the app deletes it.
    messageRetentionDays: z
      .number()
      .int()
      .min(1)
      .max(3650)
      .nullable()
      .default(null),
    // Where the app is told of its events (https; see
    // `integration.webhook.rules.ts`), or null for none.
    webhookUrl: z.string().max(2000).nullable().default(null),
    // The signing secret, sealed with the second factor's keys (never stored
    // clear, never returned after it was created or rotated).
    webhookSecret: z.string().nullable().default(null),
    // When the consumer answered 410 Gone: no event is sent until the
    // administrator sets the address again.
    webhookDisabledAt: z.date().nullable().default(null),
    // The Clavix client (client credentials) that speaks for this app, or null
    // for none: a machine token whose `client_id` is this one is the app (see
    // `integration.machine.ts`). One client belongs to one app.
    clavixClientId: z.string().min(1).max(200).nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    { key: { name: 1 }, name: "integration_apps_name", unique: true },
    {
      key: { clavixClientId: 1 },
      name: "integration_apps_clavix_client",
      unique: true,
      partialFilterExpression: { clavixClientId: { $type: "string" } },
    },
  ],
});

// A service key of an app. The full key `rx_<keyId>_<secret>` is shown once at
// creation and never stored: only `secretHash`, the SHA-256 of the secret, is.
export const integrationKeys = defineCollection({
  name: "integrationKeys",
  schema: z.object({
    _id: id(),
    // The public part of the key, 16 hex characters.
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    // SHA-256 of the secret, hex.
    secretHash: z.string().regex(/^[0-9a-f]{64}$/),
    appId: z.string().min(1),
    scopes: z.array(z.enum(integrationScopes)).min(1),
    lastUsedAt: z.date().nullable().default(null),
    revokedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    { key: { keyId: 1 }, name: "integration_keys_key_id", unique: true },
    { key: { appId: 1, createdAt: -1 }, name: "integration_keys_app" },
  ],
});

export type IntegrationAppDocument = ReadDocumentOf<typeof integrationApps>;
export type IntegrationKeyDocument = ReadDocumentOf<typeof integrationKeys>;
