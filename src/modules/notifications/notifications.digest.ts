import type { Mailer } from "@softistx/mail";
import type { Notify } from "@softistx/notify";
import type { Db } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { Ticker } from "../models";
import type { NoticeType } from "./notifications.catalogue";

export const DIGEST_INTERVAL_MS = 60 * 60 * 1000;
export const DIGEST_AFTER_MS = 24 * 60 * 60 * 1000;
export const DIGEST_BATCH = 200;

export interface DigestPorts {
  mongo: AppMongo;
  // The driver's `Db`, for the notices @softistx/notify-mongo keeps.
  db: Db;
  notify: Pick<Notify<NoticeType>, "preferences">;
  mailer: Mailer;
  ticker: Ticker;
  from: string;
  // ruxia-ui's origin: the link of the mail.
  uiOrigin: string;
  now: () => Date;
  log: (message: string) => void;
}

type Words = { subject: (n: number) => string; body: (n: number) => string };

const WORDS: Record<"fr" | "en", Words> = {
  fr: {
    subject: (n) =>
      n === 1
        ? "Une notification vous attend"
        : `${n} notifications vous attendent`,
    body: (n) =>
      `Vous avez ${n} ${n === 1 ? "notification non lue" : "notifications non lues"} sur ruxia.`,
  },
  en: {
    subject: (n) =>
      n === 1 ? "A notification is waiting" : `${n} notifications are waiting`,
    body: (n) =>
      `You have ${n} unread ${n === 1 ? "notification" : "notifications"} on ruxia.`,
  },
};

// The digest of the notices a member left unread for 24 hours, by mail, for the
// types whose mail channel they have on: one generic mail with the count and a
// link, never the content of a message. A notice is counted in one digest only
// (`notifyDigests.lastSentAt`). Started from src/server.ts only, never in
// tests, which call `tick` themselves. A system job across members.
export class NoticesDigest {
  private stopTicking: (() => void) | undefined;
  private running = false;

  constructor(private readonly ports: DigestPorts) {}

  start() {
    if (this.stopTicking) return;
    this.stopTicking = this.ports.ticker(DIGEST_INTERVAL_MS, () => {
      void this.tick();
    });
  }

  stop() {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  // One pass, skipped while the previous one runs. It never throws. Returns
  // how many mails it sent.
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const limit = new Date(this.ports.now().getTime() - DIGEST_AFTER_MS);
      const waiting = await this.ports.db
        .collection<{
          iss: string;
          sub: string;
          type: string;
          createdAt: Date;
        }>("notifyNotices")
        .aggregate<{
          _id: { iss: string; sub: string };
          types: string[];
          newest: Date;
        }>([
          { $match: { inApp: true, readAt: null, createdAt: { $lt: limit } } },
          {
            $group: {
              _id: { iss: "$iss", sub: "$sub" },
              types: { $push: "$type" },
              newest: { $max: "$createdAt" },
            },
          },
          { $limit: DIGEST_BATCH },
        ])
        .toArray();
      for (const row of waiting) {
        if (await this.digest(row._id, row.types, row.newest)) sent += 1;
      }
    } catch (error) {
      this.ports.log(`notices digest failed: ${(error as Error).name}`);
    } finally {
      this.running = false;
    }
    return sent;
  }

  private async digest(
    recipient: { iss: string; sub: string },
    types: readonly string[],
    newest: Date,
  ): Promise<boolean> {
    try {
      const memberId = recipient.sub;
      const previous =
        await this.ports.mongo.db.notifyDigests.findById(memberId);
      if (previous?.lastSentAt && previous.lastSentAt >= newest) return false;
      const preferences = await this.ports.notify.preferences.get(recipient);
      const count = await this.ports.db
        .collection("notifyNotices")
        .countDocuments({
          iss: recipient.iss,
          sub: recipient.sub,
          inApp: true,
          readAt: null,
          type: {
            $in: [...new Set(types)].filter(
              (type) => preferences.value[type as NoticeType]?.mail === true,
            ),
          },
          createdAt: {
            $lt: new Date(this.ports.now().getTime() - DIGEST_AFTER_MS),
            ...(previous ? { $gt: previous.lastSentAt } : {}),
          },
        });
      if (count === 0) {
        await this.remember(memberId, newest);
        return false;
      }
      const member = await this.ports.mongo.db.members.findById(memberId);
      if (!member || member.disabledAt !== null || member.movedTo) return false;
      const words = WORDS[member.locale];
      const link = `${this.ports.uiOrigin}/`;
      await this.ports.mailer.send({
        from: { name: "ruxia", address: this.ports.from },
        to: member.email,
        subject: words.subject(count),
        text: `${words.body(count)}\n${link}`,
        html: `<p>${words.body(count)}</p><p><a href="${link}">${link}</a></p>`,
      });
      await this.remember(memberId, newest);
      return true;
    } catch (error) {
      this.ports.log(`notices digest not sent: ${(error as Error).name}`);
      return false;
    }
  }

  private async remember(memberId: string, at: Date) {
    // Stamped with the member the digest is for (a system job has no viewer).
    await this.ports.mongo
      .as(memberId)
      .db.notifyDigests.upsert({ _id: memberId }, { lastSentAt: at });
  }
}
