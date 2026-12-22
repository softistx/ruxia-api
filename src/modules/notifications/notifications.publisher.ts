import type { Notify } from "@softistx/notify";
import type { Db } from "mongodb";
import type { AppMongo } from "../../config/db";
import { isOnline } from "../social/direct.rules";
import type { NoticeType } from "./notifications.catalogue";
import type {
  NoticeEvent,
  NoticePort,
  NoticeWithdrawal,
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
        ref: refOf(event),
        data: dataOf(event),
      });
    } catch (error) {
      this.ports.log(`notice ${event.type} not sent: ${(error as Error).name}`);
    }
  }

  // Deletes the notice from the member's centre (the store of
  // @softistx/notify-mongo has no delete of its own). A push already shown
  // stays on the device.
  async withdraw(notice: NoticeWithdrawal): Promise<void> {
    try {
      await this.deps.db.collection("notifyNotices").deleteMany({
        iss: this.ports.iss,
        sub: notice.to,
        type: notice.type,
        ref:
          notice.type === "group-call"
            ? channelRef(notice.cercleId, notice.conversationId)
            : notice.callId,
      });
    } catch (error) {
      this.ports.log(
        `notice ${notice.type} not withdrawn: ${(error as Error).name}`,
      );
    }
  }

  // A message (direct or in a group) makes a notice only for a member who is
  // away (no live stream touched their presence within the window), whose
  // conversation is not muted, and who has no unread notice of that
  // conversation already (one per thread, not one per message). A mention is
  // never held back by the group's mute. Everything else always does.
  private async wanted(event: NoticeEvent): Promise<boolean> {
    if (!isThread(event)) return true;
    const presence = await this.deps.mongo.db.presenceSettings.findById(
      event.to,
    );
    if (isOnline(presence?.lastSeenAt ?? null, this.ports.now())) return false;
    if (
      event.type !== "group-mention" &&
      event.type !== "cercle-mention" &&
      (await this.muted(event))
    ) {
      return false;
    }
    const unread = await this.deps.db
      .collection("notifyNotices")
      .countDocuments(
        {
          iss: this.ports.iss,
          sub: event.to,
          type: event.type,
          ref: refOf(event),
          readAt: null,
        },
        { limit: 1 },
      );
    return unread === 0;
  }

  private async muted(event: Extract<NoticeEvent, { conversationId: string }>) {
    const conversation =
      event.type === "direct-message"
        ? await this.deps.mongo.db.directConversations.findById(
            event.conversationId,
          )
        : await this.deps.mongo.db.groups.findById(event.conversationId);
    return conversation?.mutedBy.includes(event.to) === true;
  }
}

// A notice about a conversation: a direct message, a group's or a mention in
// a channel.
const isThread = (
  event: NoticeEvent,
): event is Extract<NoticeEvent, { conversationId: string }> =>
  event.type === "direct-message" ||
  event.type === "group-message" ||
  event.type === "group-mention" ||
  event.type === "cercle-mention";

// What a notice carries beside its reference: who caused it, and for a call
// its kind (the text says audio or video).
const dataOf = (event: NoticeEvent) =>
  event.type === "call-incoming" || event.type === "call-missed"
    ? { fromId: event.from, kind: event.kind }
    : { fromId: event.from };

// A conversation's reference, a channel's as `cercle/channel`.
const channelRef = (cercleId: string | null, conversationId: string) =>
  cercleId === null ? conversationId : `${cercleId}/${conversationId}`;

// What a notice refers to: its thread (a channel's as `cercle/channel`), the
// report, or the member who caused it.
const refOf = (event: NoticeEvent) => {
  if (event.type === "call-incoming" || event.type === "call-missed") {
    return event.callId;
  }
  if (event.type === "cercle-mention" || event.type === "group-call") {
    return channelRef(event.cercleId, event.conversationId);
  }
  if (event.type === "report-decided") return event.reportId;
  return isThread(event) ? event.conversationId : event.from;
};
