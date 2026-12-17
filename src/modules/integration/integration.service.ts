import { ConflictError } from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import {
  appNotFound,
  clientTaken,
  invalidClientId,
  keyNotFound,
  limitedKey,
  nameTaken,
  scopeDenied,
  scopesNotAllowed,
  unauthorized,
} from "./integration.errors";
import { hashSecret, makeKey, secretMatches } from "./integration.keys";
import type { MachineIdentity } from "./integration.machine";
import type {
  IntegrationAppDocument,
  IntegrationKeyDocument,
  IntegrationScope,
  IntegrationStatus,
} from "./integration.model";
import {
  holdsScopes,
  isClientId,
  machineScopes,
  normalScopes,
  parseKey,
} from "./integration.rules";

// Who a service key speaks for: its app and the scopes the key holds (the
// key's, within the app's).
export interface IntegrationViewer {
  appId: string;
  appName: string;
  keyId: string;
  scopes: IntegrationScope[];
}

// A key is marked used at most once a minute.
export const USED_EVERY_MS = 60_000;

// What stands in for the stored hash of a key that does not exist, so that an
// unknown key costs the same comparison as a known one.
const NO_HASH = hashSecret("no such key");

type Ports = {
  mongo: Pick<AppMongo, "db">;
  // The per-key limit: counts one request, throws `Throttled` past it.
  limit: (keyId: string) => () => Promise<void>;
  now: () => Date;
};

export type CreatedKey = {
  // The full key, shown once: never stored, never logged.
  key: string;
  record: IntegrationKeyDocument;
};

const isDuplicate = (error: unknown) =>
  error instanceof ConflictError ||
  (error as { code?: unknown } | null)?.code === 11000;

// The integration apps and their keys. Resolving a bearer
// (`authenticate`) is what every integration request starts with; the rest is
// the operator's and the administrators' (guarded by `requireAdmin`).
export class IntegrationService {
  constructor(private readonly ports: Ports) {}

  private get apps() {
    return this.ports.mongo.db.integrationApps;
  }

  private get keys() {
    return this.ports.mongo.db.integrationKeys;
  }

  // The viewer of an `rx_` bearer. Every refusal of the key itself (unknown,
  // malformed, revoked, wrong secret, disabled app) is the same 401
  // `integration.errors.unauthorized`; the hash is compared in constant time.
  // A key past its limit is 429.
  async authenticate(bearer: string): Promise<IntegrationViewer> {
    const parsed = parseKey(bearer);
    const key = parsed
      ? await this.keys.findFirst({ keyId: parsed.keyId })
      : null;
    const matches = secretMatches(
      parsed?.secret ?? "",
      key?.secretHash ?? NO_HASH,
    );
    if (!parsed || !key || !matches || key.revokedAt) throw unauthorized();
    const app = await this.apps.findById(key.appId);
    if (!app || app.status !== "active") throw unauthorized();
    await limitedKey(this.ports.limit(key.keyId));
    await this.touch(key);
    return {
      appId: String(app._id),
      appName: app.name,
      keyId: key.keyId,
      scopes: key.scopes.filter((scope) => app.scopes.includes(scope)),
    };
  }

  // The viewer of a verified Clavix machine token: the app that linked the
  // token's client, with the scopes the token holds within the app's. An
  // unlinked client and a disabled app are the same 401 as a bad key; a token
  // holding none of the app's scopes is 403. It is counted against the same
  // limit as a key, under `clavix:<clientId>`.
  async authenticateMachine(
    identity: MachineIdentity,
  ): Promise<IntegrationViewer> {
    const app = await this.apps.findFirst({
      clavixClientId: identity.clientId,
    });
    if (!app || app.status !== "active") throw unauthorized();
    const keyId = `clavix:${identity.clientId}`;
    await limitedKey(this.ports.limit(keyId));
    const scopes = machineScopes(identity.scopes).filter((scope) =>
      app.scopes.includes(scope),
    );
    if (scopes.length === 0) throw scopeDenied();
    return { appId: String(app._id), appName: app.name, keyId, scopes };
  }

  // Links the Clavix client of an app (null clears the link, which refuses
  // that client's tokens at once). A client speaks for one app only.
  async setClavixClient(id: string, clientId: string | null) {
    const app = await this.appById(id);
    const wanted = clientId === null ? null : clientId.trim();
    if (wanted !== null && !isClientId(wanted)) throw invalidClientId();
    try {
      await this.apps.raw.updateOne(
        { _id: app._id },
        { $set: { clavixClientId: wanted, updatedAt: this.ports.now() } },
      );
    } catch (error) {
      if (isDuplicate(error)) throw clientTaken();
      throw error;
    }
    return this.appById(id);
  }

  // `lastUsedAt`, written when it is over a minute old (or never set).
  private async touch(key: IntegrationKeyDocument) {
    const now = this.ports.now();
    await this.keys.raw.updateOne(
      {
        _id: key._id,
        $or: [
          { lastUsedAt: null },
          { lastUsedAt: { $lt: new Date(now.getTime() - USED_EVERY_MS) } },
        ],
      },
      { $set: { lastUsedAt: now } },
    );
  }

  async createApp(name: string, scopes: IntegrationScope[]) {
    try {
      return await this.apps.create({
        name: name.trim(),
        scopes: normalScopes(scopes),
        status: "active",
        messageRetentionDays: null,
        clavixClientId: null,
      });
    } catch (error) {
      if (isDuplicate(error)) throw nameTaken();
      throw error;
    }
  }

  async appById(id: string): Promise<IntegrationAppDocument> {
    const app = await this.apps.findById(id);
    if (!app) throw appNotFound();
    return app;
  }

  async listApps() {
    return this.apps.findMany({
      filter: {},
      sort: { createdAt: -1, _id: -1 },
      limit: 500,
    });
  }

  async setStatus(id: string, status: IntegrationStatus) {
    const app = await this.appById(id);
    await this.apps.raw.updateOne(
      { _id: app._id },
      { $set: { status, updatedAt: this.ports.now() } },
    );
    return this.appById(id);
  }

  // How long the app's conversations are kept after their last message, in
  // days; null keeps them until the app deletes them.
  async setMessageRetention(id: string, days: number | null) {
    const app = await this.appById(id);
    await this.apps.raw.updateOne(
      { _id: app._id },
      { $set: { messageRetentionDays: days, updatedAt: this.ports.now() } },
    );
    return this.appById(id);
  }

  // A key for an app, holding `scopes` (all the app's when left out), which
  // must be within the app's. The full key is in the answer, once.
  async createKey(
    appId: string,
    scopes?: IntegrationScope[] | null,
  ): Promise<CreatedKey> {
    const app = await this.appById(appId);
    const wanted = normalScopes(scopes ?? app.scopes);
    if (wanted.length === 0 || !holdsScopes(app.scopes, wanted)) {
      throw scopesNotAllowed();
    }
    const made = makeKey();
    const record = await this.keys.create({
      keyId: made.keyId,
      secretHash: made.secretHash,
      appId: String(app._id),
      scopes: wanted,
      lastUsedAt: null,
      revokedAt: null,
    });
    return { key: made.key, record };
  }

  async listKeys(appId: string) {
    const app = await this.appById(appId);
    return this.keys.findMany({
      filter: { appId: String(app._id) },
      sort: { createdAt: -1, _id: -1 },
      limit: 500,
    });
  }

  // Revokes a key now (idempotent: a revoked key keeps its first date).
  async revokeKey(id: string) {
    const key = await this.keys.findById(id);
    if (!key) throw keyNotFound();
    await this.keys.raw.updateOne(
      { _id: key._id, revokedAt: null },
      { $set: { revokedAt: this.ports.now(), updatedAt: this.ports.now() } },
    );
    return (await this.keys.findById(id)) ?? key;
  }

  // Revokes a key by its public id (the operator script).
  async revokeByKeyId(keyId: string) {
    const key = await this.keys.findFirst({ keyId });
    if (!key) throw keyNotFound();
    return this.revokeKey(String(key._id));
  }
}
