import type { Ticker } from "../models";
import type { VoiceClips } from "./voice.clips.service";

export const VOICE_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const VOICE_PURGE_BATCH = 200;

export interface VoicePurgePorts {
  clips: Pick<VoiceClips, "sweepAll">;
  ticker: Ticker;
  intervalMs: number;
  batch: number;
  log: (message: string) => void;
}

// Removes, daily, the clips nobody transcribed within the retention (a member
// who recorded and left). Started from src/server.ts only, never in tests,
// which call `tick` themselves. A system job: it reads and deletes across
// members and exposes no content.
export class VoiceClipsPurge {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: VoicePurgePorts) {}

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

  // One sweep, skipped while the previous one runs: batches until a short one.
  // It never throws. Returns how many clips it removed.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let removed = 0;
    try {
      for (;;) {
        const taken = await this.ports.clips.sweepAll(this.ports.batch);
        removed += taken;
        if (taken < this.ports.batch) break;
      }
    } catch (error) {
      this.ports.log(`voice clips purge failed: ${(error as Error).name}`);
    } finally {
      this.running = false;
    }
    return removed;
  }
}
