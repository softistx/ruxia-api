import {
  type Notify,
  NotifyError,
  type PushSubscriptionJson,
} from "@softistx/notify";
import type { Viewer } from "../../auth/viewer";
import type { NoticeType } from "./notifications.catalogue";
import {
  channelLocked,
  invalidSubscription,
  pushUnavailable,
  unknownType,
} from "./notifications.errors";
import type { NotificationsPorts } from "./notifications.integrity";
import {
  type ChannelName,
  channelOf,
  NOTICES_PAGE_MAX,
  nameOfChannel,
  recipientOf,
} from "./notifications.utils";

// A refusal of @softistx/notify, as the API's own coded refusal.
async function refusing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof NotifyError)) throw error;
    switch (error.code) {
      case "push-unavailable":
        throw pushUnavailable();
      case "invalid-subscription":
        throw invalidSubscription();
      case "channel-locked":
        throw channelLocked();
      case "unknown-type":
      case "unknown-channel":
        throw unknownType();
      default:
        throw error;
    }
  }
}

export interface PreferenceChange {
  type: string;
  channel: ChannelName;
  enabled?: boolean | null | undefined;
}

// The viewer's own notices, preferences and push devices, for one request: the
// resolver ran the member guard first. Everything is read for the viewer, never
// for an id in an argument.
export class NotificationsService {
  constructor(
    private readonly notify: Pick<
      Notify<NoticeType>,
      | "notices"
      | "markRead"
      | "markSeen"
      | "preferences"
      | "subscribePush"
      | "unsubscribePush"
    >,
    private readonly ports: Pick<NotificationsPorts, "iss">,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("notifications: needs a viewer");
    return recipientOf(this.ports.iss, this.viewer.id);
  }

  // A page of the notices, the newest first, with the unread count.
  async notices(args: {
    first?: number | null | undefined;
    after?: string | null | undefined;
    unread?: boolean | null | undefined;
  }) {
    const page = await this.notify.notices.list(this.me, {
      first: Math.min(Math.max(args.first ?? 20, 1), NOTICES_PAGE_MAX),
      ...(args.after ? { after: args.after } : {}),
      ...(args.unread ? { unread: true } : {}),
    });
    return {
      edges: page.items.map((node) => ({ cursor: node.id, node })),
      pageInfo: page.pageInfo,
      unreadCount: page.unreadCount,
      seenUpTo: page.seenUpTo,
    };
  }

  // Reads these notices, or every unread one when `ids` is empty or absent.
  markRead(ids: readonly string[] | null | undefined) {
    return this.notify.markRead(this.me, ids && ids.length > 0 ? ids : "all");
  }

  // The bell was opened: everything up to `upTo` was seen (not read).
  async markSeen(upTo: Date) {
    await this.notify.markSeen(this.me, upTo);
    return true;
  }

  // Registers this browser for Web Push; `push-unavailable` when the server
  // holds no key, `invalid-subscription` when the endpoint is not a push service.
  subscribePush(subscription: PushSubscriptionJson) {
    return refusing(() => this.notify.subscribePush(this.me, subscription));
  }

  unsubscribePush(endpoint: string) {
    return this.notify.unsubscribePush(this.me, endpoint);
  }

  async preferences() {
    return view(await this.notify.preferences.get(this.me));
  }

  async updatePreferences(args: {
    preferences?: readonly PreferenceChange[] | null | undefined;
    showPreviews?: boolean | null | undefined;
  }) {
    const value: Record<
      string,
      Partial<Record<"inApp" | "push" | "mail", boolean | null>>
    > = {};
    for (const row of args.preferences ?? []) {
      const channels = value[row.type] ?? {};
      channels[channelOf(row.channel)] = row.enabled ?? null;
      value[row.type] = channels;
    }
    const updated = await refusing(() =>
      this.notify.preferences.update(this.me, {
        value,
        ...(args.showPreviews == null
          ? {}
          : { showPreviews: args.showPreviews }),
      }),
    );
    return view(updated);
  }
}

// The preferences as the schema words them: a row per type and channel.
function view(
  preferences: Awaited<ReturnType<Notify<NoticeType>["preferences"]["get"]>>,
) {
  const rows = Object.entries(preferences.value).flatMap(([type, channels]) =>
    (Object.entries(channels) as [keyof typeof channels, boolean][]).map(
      ([channel, enabled]) => ({
        type,
        channel: nameOfChannel(channel),
        enabled,
      }),
    ),
  );
  return {
    preferences: rows,
    showPreviews: preferences.showPreviews,
    push: preferences.push,
  };
}
