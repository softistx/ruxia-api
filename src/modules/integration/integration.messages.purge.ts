import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import { purgeCutoff, retentionCutoff } from "./integration.messages.rules";

export const INTEGRATION_MESSAGES_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const INTEGRATION_MESSAGES_PURGE_BATCH = 200;

export interface IntegrationMessagesPurgePorts {
  mongo: Pick<AppMongo, "db">;
  now: () => Date;
  ticker: Ticker;
  intervalMs: number;
  batch: number;
  log: (message: string) => void;
}

// Daily: (1) deletes, softly, the conversations of the apps that set a
// `messageRetentionDays` and that saw no message (or creation) for that long;
// (2) removes for good the conversations deleted, by their app or by (1), more
// than a week ago, with their messages. Started from src/server.ts only, never
// in tests, which call `tick` themselves. A system job: it reads and writes
// across apps (raw, no viewer) and logs and returns no content, only counts.
export class IntegrationMessagesPurge {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: IntegrationMessagesPurgePorts) {}

  start() {
    if (this.stopTicking) return;
    this.stopTicking = this.ports.ticker(this.ports.intervalMs, () => {
      void this.tick();
    });
  }

  stop() {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  // One pass, skipped while the previous one runs. It never throws.
  async tick(): Promise<{ deleted: number; purged: number }> {
    if (this.running) return { deleted: 0, purged: 0 };
    this.running = true;
    try {
      return {
        deleted: await this.expire(),
        purged: await this.purge(),
      };
    } catch (error) {
      this.ports.log(
        `integration messages purge failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      return { deleted: 0, purged: 0 };
    } finally {
      this.running = false;
    }
  }

  // Soft-deletes what an app's retention has outlived; how many conversations.
  private async expire() {
    const { mongo, batch } = this.ports;
    const now = this.ports.now();
    let deleted = 0;
    const apps = await mongo.db.integrationApps.raw
      .find({ messageRetentionDays: { $ne: null } })
      .toArray();
    for (const app of apps) {
      if (app.messageRetentionDays == null) continue;
      const due = await mongo.db.integrationConversations.raw
        .find({
          appId: String(app._id),
          deletedAt: null,
          activeAt: { $lte: retentionCutoff(now, app.messageRetentionDays) },
        })
        .limit(batch)
        .toArray();
      if (due.length === 0) continue;
      const ids = due.map((c) => c._id);
      const done = await mongo.db.integrationConversations.raw.updateMany(
        { _id: { $in: ids }, deletedAt: null },
        { $set: { deletedAt: now, updatedAt: now } },
      );
      await mongo.db.integrationMessages.raw.updateMany(
        {
          conversationId: { $in: ids.map(String) },
          deletedAt: null,
        },
        { $set: { deletedAt: now, updatedAt: now } },
      );
      deleted += done.modifiedCount;
    }
    return deleted;
  }

  // Removes for good the conversations deleted before the grace; how many.
  // The messages go first, so a failure leaves the conversation to the next
  // pass; the conversation goes by a conditional delete.
  private async purge() {
    const { mongo, batch } = this.ports;
    const cutoff = purgeCutoff(this.ports.now());
    const old = await mongo.db.integrationConversations.raw
      .find({ deletedAt: { $lte: cutoff } })
      .limit(batch)
      .toArray();
    if (old.length === 0) return 0;
    const ids = old.map((c) => c._id);
    await mongo.db.integrationMessages.raw.deleteMany({
      conversationId: { $in: ids.map(String) },
    });
    const done = await mongo.db.integrationConversations.raw.deleteMany({
      _id: { $in: ids },
      deletedAt: { $lte: cutoff },
    });
    return done.deletedCount;
  }
}
