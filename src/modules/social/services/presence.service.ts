import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { DirectEvents } from "../direct.events";
import {
  defaultVisibility,
  GHOST_HOUR_MS,
  isOnline,
  PRESENCE_FANOUT,
  seen,
  type Visibility,
} from "../direct.rules";
import { otherOf } from "../social.utils";

export type GhostMode = "OFF" | "HOUR" | "UNTIL_OFF";

export type PresenceView = {
  memberId: string;
  online: boolean;
  lastSeenAt: Date | null;
};

// A member's privacy choices (presence, typing, read receipts, ghost mode) and
// what the viewer may see of their friends' presence. Reciprocal: a signal
// shows only when both sides show it. For one request: the resolver ran the
// member guard first.
export class PresenceService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly ports: { now: () => Date; events: DirectEvents },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The visibility of these members (the default for one with no row).
  async visibilityOf(ids: readonly string[]) {
    const rows = await this.mongo.db.presenceSettings.findMany({
      filter: { _id: { $in: [...ids] } },
    });
    const byId = new Map(rows.map((row) => [row._id, row]));
    return new Map<string, Visibility & { lastSeenAt: Date | null }>(
      ids.map((id) => {
        const row = byId.get(id);
        return [
          id,
          row
            ? {
                showPresence: row.showPresence,
                showTyping: row.showTyping,
                showReceipts: row.showReceipts,
                ghost: row.ghost,
                ghostUntil: row.ghostUntil,
                lastSeenAt: row.lastSeenAt,
              }
            : { ...defaultVisibility, lastSeenAt: null },
        ];
      }),
    );
  }

  // The viewer's own choices.
  async mine() {
    const [mine] = [...(await this.visibilityOf([this.actor])).values()];
    return mine ?? { ...defaultVisibility, lastSeenAt: null };
  }

  async update(input: {
    showPresence?: boolean | null | undefined;
    showTyping?: boolean | null | undefined;
    showReceipts?: boolean | null | undefined;
  }) {
    const values: Partial<Visibility> = {};
    if (input.showPresence != null) values.showPresence = input.showPresence;
    if (input.showTyping != null) values.showTyping = input.showTyping;
    if (input.showReceipts != null) values.showReceipts = input.showReceipts;
    await this.mongo
      .as(this.actor)
      .db.presenceSettings.upsert({ _id: this.actor }, values);
    return this.mine();
  }

  async setGhost(mode: GhostMode) {
    const now = this.ports.now();
    const values =
      mode === "OFF"
        ? { ghost: false, ghostUntil: null }
        : mode === "HOUR"
          ? { ghost: true, ghostUntil: new Date(now.getTime() + GHOST_HOUR_MS) }
          : { ghost: true, ghostUntil: null };
    await this.mongo
      .as(this.actor)
      .db.presenceSettings.upsert({ _id: this.actor }, values);
    return this.mine();
  }

  // The ids of the viewer's friends, at most `PRESENCE_FANOUT`.
  async friendIds(memberId: string) {
    const found = await this.mongo.db.friendships.findMany({
      filter: {
        status: "ACCEPTED",
        $or: [{ requesterId: memberId }, { addresseeId: memberId }],
      },
      limit: PRESENCE_FANOUT,
    });
    return found.map((f) => otherOf(f, memberId));
  }

  // What the viewer sees of their friends' presence: only a friend who shows
  // it while the viewer does too.
  async ofFriends(): Promise<PresenceView[]> {
    const me = this.actor;
    const now = this.ports.now();
    const ids = await this.friendIds(me);
    const visibility = await this.visibilityOf([me, ...ids]);
    const unseen = { ...defaultVisibility, lastSeenAt: null };
    const mine = visibility.get(me) ?? unseen;
    return ids.map((id) => {
      const other = visibility.get(id) ?? unseen;
      const shown = seen(mine, other, now, "presence");
      return {
        memberId: id,
        online: shown && isOnline(other.lastSeenAt ?? null, now),
        lastSeenAt: shown ? (other.lastSeenAt ?? null) : null,
      };
    });
  }

  // What the viewer sees of these members' presence: only a friend who shows
  // it while the viewer does too (anyone else reads as hidden).
  async ofMembers(ids: readonly string[]): Promise<Map<string, PresenceView>> {
    const me = this.actor;
    const now = this.ports.now();
    const unique = [...new Set(ids)].filter((id) => id !== me);
    const hidden = (memberId: string): PresenceView => ({
      memberId,
      online: false,
      lastSeenAt: null,
    });
    const result = new Map(ids.map((id) => [id, hidden(id)]));
    if (unique.length === 0) return result;
    const links = await this.mongo.db.friendships.findMany({
      filter: {
        status: "ACCEPTED",
        $or: [
          { requesterId: me, addresseeId: { $in: unique } },
          { addresseeId: me, requesterId: { $in: unique } },
        ],
      },
      limit: unique.length,
    });
    const friends = links.map((link) => otherOf(link, me));
    if (friends.length === 0) return result;
    const visibility = await this.visibilityOf([me, ...friends]);
    const unseen = { ...defaultVisibility, lastSeenAt: null };
    const mine = visibility.get(me) ?? unseen;
    for (const id of friends) {
      const other = visibility.get(id) ?? unseen;
      if (!seen(mine, other, now, "presence")) continue;
      result.set(id, {
        memberId: id,
        online: isOnline(other.lastSeenAt ?? null, now),
        lastSeenAt: other.lastSeenAt ?? null,
      });
    }
    return result;
  }

  private queued = new Map<string, PromiseWithResolvers<PresenceView>>();

  // One member's presence for the viewer. The calls made in the same tick (the
  // rows of a list) are answered by one read.
  of(memberId: string): Promise<PresenceView> {
    const known = this.queued.get(memberId);
    if (known) return known.promise;
    const waiter = Promise.withResolvers<PresenceView>();
    this.queued.set(memberId, waiter);
    if (this.queued.size === 1) {
      queueMicrotask(() => {
        const batch = this.queued;
        this.queued = new Map();
        this.ofMembers([...batch.keys()]).then(
          (views) => {
            for (const [id, w] of batch) {
              w.resolve(
                views.get(id) ?? {
                  memberId: id,
                  online: false,
                  lastSeenAt: null,
                },
              );
            }
          },
          (error) => {
            for (const w of batch.values()) w.reject(error);
          },
        );
      });
    }
    return waiter.promise;
  }

  // Refreshes the viewer's last-seen.
  async touch() {
    await this.mongo
      .as(this.actor)
      .db.presenceSettings.upsert(
        { _id: this.actor },
        { lastSeenAt: this.ports.now() },
      );
  }

  // The member's stream opened: they are online, their friends are told.
  async opened() {
    await this.touch();
    await this.announce(true);
  }

  async closed() {
    await this.touch();
    await this.announce(false);
  }

  // Tells the friends who may see it (both show presence) that the viewer came
  // or left.
  private async announce(on: boolean) {
    const me = this.actor;
    const now = this.ports.now();
    const ids = await this.friendIds(me);
    const visibility = await this.visibilityOf([me, ...ids]);
    const mine = visibility.get(me) ?? { ...defaultVisibility };
    for (const id of ids) {
      const other = visibility.get(id) ?? { ...defaultVisibility };
      if (!seen(mine, other, now, "presence")) continue;
      await this.ports.events.publish(id, {
        type: "presence",
        memberId: me,
        on,
        at: now.toISOString(),
      });
    }
  }
}
