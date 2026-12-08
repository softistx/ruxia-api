import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import type { NoticePort } from "../notifications";
import type { DirectEvents } from "../social/direct.events";
import { RING_SECONDS } from "./calls.rules";
import { markMissed } from "./calls.utils";

export const CALLS_SWEEP_INTERVAL_MS = 10_000;

export interface CallsSweepPorts {
  mongo: Pick<AppMongo, "as" | "db">;
  events: DirectEvents;
  notices: NoticePort;
  now: () => Date;
  ticker: Ticker;
  intervalMs: number;
  log: (message: string) => void;
}

// Misses, every few seconds, the calls that rang their 30 seconds with no
// reader (both parties closed the app). Started from src/server.ts only, never
// in tests, which call `tick` themselves. A system job: it reads across
// members, tells both parties of each call it ends and gives the callee a
// `call-missed` notice.
export class CallsSweep {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: CallsSweepPorts) {}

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

  // One sweep, skipped while the previous one runs. It never throws. Returns
  // how many calls it missed.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let missed = 0;
    try {
      const before = new Date(this.ports.now().getTime() - RING_SECONDS * 1000);
      const stale = await this.ports.mongo.db.calls.findMany({
        filter: { state: "RINGING", createdAt: { $lte: before } },
      });
      for (const call of stale) {
        await markMissed(this.ports, call);
        missed += 1;
      }
    } catch (error) {
      this.ports.log(
        `calls sweep failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    } finally {
      this.running = false;
    }
    return missed;
  }
}
