import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import { DRAFT_TTL_DAYS } from "./studio.rules";

export const STUDIO_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface StudioPurgePorts {
  mongo: Pick<AppMongo, "db">;
  ticker: Ticker;
  now: () => Date;
  intervalMs: number;
  log: (message: string) => void;
}

// Removes, daily, the studio drafts nobody changed for 30 days. Started from
// src/server.ts only, never in tests, which call `tick` themselves. A system
// job: it deletes across members (raw, no viewer) and reads and logs no
// content, only a count.
export class StudioDraftsPurge {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: StudioPurgePorts) {}

  start() {
    if (this.stopTicking) return;
    this.stopTicking = this.ports.ticker(this.ports.intervalMs, () => {
      void this.tick();
    });
    void this.tick();
  }

  stop() {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  // One purge, skipped while the previous one runs. It never throws. Returns
  // how many drafts it removed.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const before = new Date(
        this.ports.now().getTime() - DRAFT_TTL_DAYS * DAY_MS,
      );
      const done = await this.ports.mongo.db.studioDrafts.raw.deleteMany({
        updatedAt: { $lt: before },
      });
      return done.deletedCount;
    } catch (error) {
      this.ports.log(`studio purge failed: ${(error as Error).name}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
