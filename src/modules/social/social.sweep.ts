import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import type { VoiceClips } from "../voice/voice.clips.service";
import type { MessageSearchPort } from "./direct.integrity";
import type { ScheduledMessageDocument } from "./models";
import type { ScheduledService } from "./services/scheduled.service";

export const SOCIAL_SWEEP_INTERVAL_MS = 30 * 1000;
export const SOCIAL_SWEEP_BATCH = 200;

export interface SocialSweepPorts {
  mongo: Pick<AppMongo, "db">;
  clips: Pick<VoiceClips, "forget">;
  search: MessageSearchPort;
  // The scheduled-message service bound to a sender, to deliver as them.
  scheduledFor: (
    senderId: string,
  ) => Promise<Pick<ScheduledService, "deliver">>;
  ticker: Ticker;
  intervalMs: number;
  batch: number;
  now: () => Date;
  log: (message: string) => void;
}

// Every half minute: deletes the ephemeral messages past their time (with their
// clip, poll, votes and search entry) and sends the scheduled messages that are
// due, each as its sender. Reads filter expired messages themselves
// (`liveFilter`), so a late sweep never leaks one. Started from src/server.ts
// only, never in tests, which call `tick` themselves. A system job: it reads
// and deletes across members and exposes no content.
export class SocialSweep {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: SocialSweepPorts) {}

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

  // One sweep, skipped while the previous one runs. It never throws; returns
  // how many messages it removed and how many scheduled ones it handled.
  async tick() {
    const done = { expired: 0, delivered: 0 };
    if (this.running) return done;
    this.running = true;
    try {
      done.expired = await this.expire();
      done.delivered = await this.deliverDue();
    } catch (error) {
      this.ports.log(`social sweep failed: ${(error as Error).name}`);
    } finally {
      this.running = false;
    }
    return done;
  }

  // Hard-deletes the messages whose time has come, in batches.
  private async expire() {
    const { db } = this.ports.mongo;
    let removed = 0;
    for (;;) {
      const stale = await db.directMessages.raw
        .find({ expiresAt: { $lte: this.ports.now() } } as never)
        .limit(this.ports.batch)
        .toArray();
      for (const message of stale) {
        const id = String(message._id);
        if (message.voiceKey) {
          await this.ports.clips.forget(message.senderId, message.voiceKey);
        }
        await this.ports.search.drop(id);
        // A call's transcript goes with its summary message.
        if (message.call) {
          await db.callTranscripts.raw.deleteMany({
            callId: message.call.callId,
          } as never);
        }
        if (message.kind === "POLL") {
          await db.pollVotes.raw.deleteMany({ pollId: id } as never);
          await db.polls.raw.deleteOne({ _id: message._id } as never);
        }
        await db.directMessages.raw.deleteOne({ _id: message._id } as never);
      }
      removed += stale.length;
      if (stale.length < this.ports.batch) return removed;
    }
  }

  // Sends the due scheduled messages, the oldest first.
  private async deliverDue() {
    const due = (await this.ports.mongo.db.scheduledMessages.raw
      .find({
        status: "PENDING",
        sendAt: { $lte: this.ports.now() },
      } as never)
      .sort({ sendAt: 1 })
      .limit(this.ports.batch)
      .toArray()) as unknown as ScheduledMessageDocument[];
    for (const row of due) {
      try {
        await (await this.ports.scheduledFor(row.senderId)).deliver(row);
      } catch (error) {
        this.ports.log(`scheduled send failed: ${(error as Error).name}`);
      }
    }
    return due.length;
  }
}
