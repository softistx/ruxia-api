import type { Notify } from "@softistx/notify";
import type { Db } from "mongodb";
import type { AppMongo } from "../../config/db";
import { isOnline } from "../social/direct.rules";
import type { NoticeType } from "./notifications.catalogue";
import type {
  NoticeEvent,
  NoticePort,
  NotificationsPorts,
} from "./notifications.integrity";
import { recipientOf } from "./notifications.utils";

// What the publisher reads: the notices' own service, the app's database (the
// presence, the conversations' mute) and the driver's `Db` for the notices
// @softistx/notify-mongo keeps, .
export interface PublisherDeps {
  notify: Pick<Notify<NoticeType>, "notify">;
  mongo: AppMongo;
  db: Db;
}

// Turns what happened (a message, a request, an acceptance) into a notice, the
// way the member chose to hear of it (@softistx/notify delivers it). It never
// throws: a notice that fails is logged and the action that caused it goes on.
export class NoticePublisher implements NoticePort {
  constructor(
    private readonly deps: PublisherDeps,
    private readonly ports: NotificationsPorts,
  ) {}

  async publish(event: NoticeEvent): Promise<void> {
    try {
      if (event.to === event.from) return;
      if (!(await this.wanted(event))) return;
      await this.deps.notify.notify(recipientOf(this.ports.iss, event.to), {
        type: event.type,
        ref:
          event.type === "direct-message" ? event.conversationId : event.from,
        data: { fromId: event.from },
      });
    } catch (error) {
      this.ports.log(`notice ${event.type} not sent: ${(error as Error).name}`);
    }
  }

  // A direct message makes a notice only for a member who is away (no live
  // stream touched their presence within the window), whose conversation is
  // not muted, and who has no unread notice of that conversation already (one
  // per thread, not one per message). Everything else always does.
  private async wanted(event: NoticeEvent): Promise<boolean> {
    if (event.type !== "direct-message") return true;
    const [presence, conversation] = await Promise.all([
      this.deps.mongo.db.presenceSettings.findById(event.to),
      this.deps.mongo.db.directConversations.findById(event.conversationId),
    ]);
    if (isOnline(presence?.lastSeenAt ?? null, this.ports.now())) return false;
    if (conversation?.mutedBy.includes(event.to)) return false;
    const unread = await this.deps.db
      .collection("notifyNotices")
      .countDocuments(
        {
          iss: this.ports.iss,
          sub: event.to,
          type: event.type,
          ref: event.conversationId,
          readAt: null,
        },
        { limit: 1 },
      );
    return unread === 0;
  }
}
