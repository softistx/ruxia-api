import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import type { CallLiveEvents } from "./integration.calls.live";
import { endedLive, tellLive } from "./integration.calls.live.events";
import { EXPIRE_AFTER_MS } from "./integration.calls.rules";
import { callEndedEvent } from "./integration.webhook.events";
import type { WebhookEvents } from "./integration.webhook.publisher";

export const INTEGRATION_CALLS_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export interface IntegrationCallsSweepPorts {
  mongo: Pick<AppMongo, "db">;
  events: WebhookEvents;
  live: CallLiveEvents;
  now: () => Date;
  ticker: Ticker;
  intervalMs: number;
  log: (message: string) => void;
}

// Ends, every few minutes, the open integration calls that saw no join for a
// day (EXPIRED). Started from src/server.ts only, never in tests, which call
// `tick` themselves. A system job: it reads and writes across apps (raw, no
// viewer) and exposes and logs no content, only a count.
export class IntegrationCallsSweep {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: IntegrationCallsSweepPorts) {}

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
  // how many calls it ended.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const now = this.ports.now();
      const { raw } = this.ports.mongo.db.integrationCalls;
      const due = await raw
        .find({
          state: "OPEN",
          activeAt: { $lte: new Date(now.getTime() - EXPIRE_AFTER_MS) },
        })
        .toArray();
      let ended = 0;
      for (const call of due) {
        // One by one, on the state read: a call that ended meanwhile is left.
        const result = await raw.updateOne(
          { _id: call._id, state: "OPEN", activeAt: call.activeAt },
          {
            $set: {
              state: "ENDED",
              endReason: "EXPIRED",
              endedAt: now,
              updatedAt: now,
            },
          },
        );
        if (result.modifiedCount === 0) continue;
        ended += 1;
        await this.ports.events.publish(callEndedEvent(call, "EXPIRED"));
        await tellLive(
          this.ports.live,
          String(call._id),
          [endedLive("EXPIRED", now)],
          this.ports.log,
        );
      }
      return ended;
    } catch (error) {
      this.ports.log(
        `integration calls sweep failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }
}
