import type { Ticker } from "../models";
import type { AvatarsSweep } from "./services/avatars-sweep.service";

export const AVATAR_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
// How long an upload may wait for its persona to link it (a gallery batch, an
// open form) before the sweep may take it.
export const AVATAR_UNLINKED_TTL_MS = 24 * 60 * 60 * 1000;

export interface AvatarPurgePorts {
  avatars: Pick<AvatarsSweep, "sweepUnlinked">;
  ticker: Ticker;
  now: () => Date;
  intervalMs: number;
  ttlMs: number;
  log: (message: string) => void;
}

// Removes, daily, the avatar uploads no persona carries after the grace.
// Started from src/server.ts only, never in tests, which call `tick`
// themselves. A system job: it reads and deletes across members and exposes
// no content.
export class PersonaAvatarsPurge {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: AvatarPurgePorts) {}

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

  // One sweep, skipped while the previous one runs. It never throws. Returns
  // how many uploads it removed.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const before = new Date(this.ports.now().getTime() - this.ports.ttlMs);
      return await this.ports.avatars.sweepUnlinked(before);
    } catch (error) {
      this.ports.log(`avatars purge failed: ${(error as Error).name}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
