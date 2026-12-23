import { searchFilter } from "@softistx/mongo/search";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { CerclePorts } from "../cercles.integrity";
import {
  CERCLE_CHANNELS_MAX,
  CERCLE_INVITES_MAX,
  CERCLE_MEMBERS_MAX,
  type CercleRole,
  type CercleVisibility,
  cercleInviteExpiry,
  cleanChannelName,
  EXPLORE_PAGE,
  isModerator,
  mayRemove,
} from "../cercles.rules";
import type {
  CercleCardPageView,
  CercleChannelView,
  CercleInvitePreviewView,
  CercleInviteView,
  CercleMemberView,
  CercleView,
} from "../cercles.utils";
import type { DirectEventInput } from "../direct.events";
import { liveFilter } from "../ephemeral.rules";
import { cleanName, type GroupColor } from "../groups.rules";
import { hashToken, newInviteToken } from "../groups.utils";
import type { CercleChannelDocument, CercleDocument } from "../models";
import {
  adultsOnly,
  cercleFull,
  cercleLimit,
  channelLimit,
  emptyName,
  invalidInvite,
  lastChannel,
  limitedSocial,
  notFound,
  notModerator,
  notOwner,
  suspended,
} from "../social.errors";
import type { SocialGraph } from "./graph.service";

const roleOf = (cercle: Pick<CercleDocument, "members">, memberId: string) =>
  cercle.members.find((m) => m.memberId === memberId)?.role ?? null;

// The viewer's Cercles, for one request: the resolver ran the member guard
// first. A Cercle belongs to its members; a public one is also read in the
// Explorer. Anyone else, a member who has not confirmed being an adult for an
// 18+ Cercle, and every closed Cercle get `not-found`. The owner and the
// moderators moderate; the owner alone changes the Cercle and its roles.
export class CerclesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: CerclePorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The Cercle when it exists and is open, whoever asks.
  private async open(id: string) {
    const cercle = await this.mongo.db.cercles.findById(id);
    if (!cercle || cercle.closedAt !== null) throw notFound();
    return cercle;
  }

  private async requireAdult(cercle: Pick<CercleDocument, "adultsOnly">) {
    const me = this.actor;
    if (cercle.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw notFound();
    }
  }

  // The Cercle, when the viewer is one of its members: what every operation
  // starts from.
  async require(id: string) {
    const cercle = await this.open(id);
    if (roleOf(cercle, this.actor) === null) throw notFound();
    await this.requireAdult(cercle);
    return cercle;
  }

  async requireModerator(id: string) {
    const cercle = await this.require(id);
    if (!isModerator(roleOf(cercle, this.actor))) throw notModerator();
    return cercle;
  }

  async requireOwner(id: string) {
    const cercle = await this.require(id);
    if (cercle.ownerId !== this.actor) throw notOwner();
    return cercle;
  }

  // The channel and its Cercle, for a member.
  private async requireChannel(id: string) {
    const channel = await this.mongo.db.cercleChannels.findById(id);
    if (!channel) throw notFound();
    return { channel, cercle: await this.require(channel.cercleId) };
  }

  async emit(
    cercle: Pick<CercleDocument, "_id" | "members">,
    what: NonNullable<DirectEventInput["what"]>,
    to: readonly string[] = cercle.members.map((m) => m.memberId),
  ) {
    for (const memberId of to) {
      await this.ports.events.publish(memberId, {
        type: "group",
        conversationId: cercle._id,
        what,
        memberId: this.actor,
      });
    }
  }

  // A Cercle made by the viewer (its owner), with one channel, `general`.
  async create(input: {
    name: string;
    description?: string | null;
    color?: GroupColor | null;
    visibility?: CercleVisibility | null;
    adultsOnly?: boolean | null;
  }): Promise<CercleView> {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    const name = cleanName(input.name);
    if (name === "") throw emptyName();
    const adults = input.adultsOnly === true;
    if (adults && !(await this.ports.adults([me])).has(me)) throw adultsOnly();
    const quota = await this.ports.quota();
    const owned = await this.mongo.db.cercles.count({
      ownerId: me,
      closedAt: null,
    });
    if (owned >= quota) throw cercleLimit(quota);
    const now = this.ports.now();
    const cercle = await this.mongo.as(me).db.cercles.create({
      _id: new ObjectId().toHexString(),
      name,
      description: cleanName(input.description ?? ""),
      color: input.color ?? "primary",
      visibility: input.visibility ?? "PUBLIC",
      adultsOnly: adults,
      ownerId: me,
      members: [{ memberId: me, role: "OWNER", joinedAt: now }],
    });
    await this.mongo.as(me).db.cercleChannels.create({
      _id: new ObjectId().toHexString(),
      cercleId: cercle._id,
      name: "general",
      reads: { [me]: now },
    });
    await this.emit(cercle, "created");
    return this.view(cercle._id);
  }

  async get(id: string) {
    await this.require(id);
    return this.view(id);
  }

  // The viewer's Cercles, the newest first.
  async list(): Promise<CercleView[]> {
    const me = this.actor;
    const found = await this.mongo.db.cercles.findMany({
      filter: { "members.memberId": me, closedAt: null },
      sort: { _id: -1 },
      limit: 100,
    });
    const adults = found.some((c) => c.adultsOnly)
      ? await this.ports.adults([me])
      : new Set<string>();
    return this.views(found.filter((c) => !c.adultsOnly || adults.has(me)));
  }

  async view(id: string): Promise<CercleView> {
    const cercle = await this.open(id);
    const [view] = await this.views([cercle]);
    if (!view) throw notFound();
    return view;
  }

  private async views(cercles: readonly CercleDocument[]) {
    const me = this.actor;
    const channels = await this.mongo.db.cercleChannels.findMany({
      filter: { cercleId: { $in: cercles.map((c) => c._id) } },
      limit: 2000,
    });
    const unread = new Map(
      await Promise.all(
        channels.map(async (c) => [c._id, await this.unreadOf(c, me)] as const),
      ),
    );
    return cercles.map((c): CercleView => {
      const mine = channels.filter((ch) => ch.cercleId === c._id);
      return {
        id: c._id,
        name: c.name,
        description: c.description,
        color: c.color,
        visibility: c.visibility,
        adultsOnly: c.adultsOnly,
        memberCount: c.members.length,
        myRole: roleOf(c, me) ?? "MEMBER",
        unreadCount: mine.reduce(
          (sum, ch) => sum + (unread.get(ch._id) ?? 0),
          0,
        ),
        muted: mine.length > 0 && mine.every((ch) => ch.mutedBy.includes(me)),
      };
    });
  }

  private unreadOf(channel: CercleChannelDocument, me: string) {
    return this.mongo.db.directMessages.count({
      conversationId: channel._id,
      senderId: { $ne: me },
      deletedAt: null,
      ...liveFilter(this.ports.now()),
      threadRootId: null,
      ...(channel.reads[me] ? { createdAt: { $gt: channel.reads[me] } } : {}),
    });
  }

  // The public Cercles, the newest first, filtered by a search of the name or
  // the description. A Cercle the viewer was suspended from, a closed one, and
  // an 18+ one (for a member who is not an adult) are left out.
  async explore(
    search: string | null | undefined,
    first: number | null | undefined,
    after: string | null | undefined,
  ): Promise<CercleCardPageView> {
    const me = this.actor;
    const size = Math.min(Math.max(first ?? EXPLORE_PAGE, 1), EXPLORE_PAGE);
    const adult = (await this.ports.adults([me])).has(me);
    const text = search?.trim() ?? "";
    const found = await this.mongo.db.cercles.findMany({
      filter: {
        visibility: "PUBLIC",
        closedAt: null,
        bannedIds: { $ne: me },
        ...(adult ? {} : { adultsOnly: false }),
        // Every typed word anywhere in the name or description.
        ...searchFilter(text, { field: ["name", "description"], mode: "raw" }),
        ...(after ? { _id: { $lt: after } } : {}),
      } as never,
      sort: { _id: -1 },
      limit: size + 1,
    });
    const page = found.slice(0, size);
    return {
      nodes: page.map((c) => ({
        id: c._id,
        name: c.name,
        description: c.description,
        color: c.color,
        adultsOnly: c.adultsOnly,
        memberCount: c.members.length,
        joined: roleOf(c, me) !== null,
      })),
      nextCursor: found.length > size ? (page.at(-1)?._id ?? null) : null,
    };
  }

  // The members with their cards: the owner, the moderators, then by joining.
  async members(id: string): Promise<CercleMemberView[]> {
    const cercle = await this.require(id);
    const cards = await this.graph.cards(
      this.actor,
      cercle.members.map((m) => m.memberId),
      undefined,
      "participants",
    );
    const rank = { OWNER: 0, MODERATOR: 1, MEMBER: 2 } as const;
    return cercle.members
      .map((m, i) => ({
        member: cards[i] as CercleMemberView["member"],
        role: m.role,
        joinedAt: m.joinedAt,
      }))
      .sort(
        (a, b) =>
          rank[a.role] - rank[b.role] ||
          a.joinedAt.getTime() - b.joinedAt.getTime(),
      );
  }

  // The owner renames, describes or recolours the Cercle, changes its
  // visibility, or turns on 18+ (only when every member confirmed being an
  // adult; it never turns off).
  async update(
    id: string,
    input: {
      name?: string | null;
      description?: string | null;
      color?: GroupColor | null;
      visibility?: CercleVisibility | null;
      adultsOnly?: boolean | null;
    },
  ) {
    const cercle = await this.requireOwner(id);
    const patch: Partial<
      Pick<
        CercleDocument,
        "name" | "description" | "color" | "visibility" | "adultsOnly"
      >
    > = {};
    if (input.name != null) {
      const name = cleanName(input.name);
      if (name === "") throw emptyName();
      patch.name = name;
    }
    if (input.description != null) {
      patch.description = cleanName(input.description);
    }
    if (input.color != null) patch.color = input.color;
    if (input.visibility != null) patch.visibility = input.visibility;
    if (input.adultsOnly === true && !cercle.adultsOnly) {
      const adults = await this.ports.adults(
        cercle.members.map((m) => m.memberId),
      );
      if (cercle.members.some((m) => !adults.has(m.memberId))) {
        throw adultsOnly();
      }
      patch.adultsOnly = true;
    }
    const updated =
      Object.keys(patch).length === 0
        ? cercle
        : await this.mongo.as(this.actor).db.cercles.update(id, patch);
    await this.emit(updated, "updated");
    return this.view(id);
  }

  // Adds the viewer to a Cercle (the guards of a join, the cap, an atomic
  // push).
  private async enter(cercle: CercleDocument) {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    if (cercle.bannedIds.includes(me)) throw suspended();
    if (cercle.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw adultsOnly();
    }
    if (roleOf(cercle, me) !== null) return this.view(cercle._id);
    const now = this.ports.now();
    const done = await this.mongo.db.cercles.raw.updateOne(
      {
        _id: cercle._id,
        closedAt: null,
        [`members.${CERCLE_MEMBERS_MAX - 1}`]: { $exists: false },
        "members.memberId": { $ne: me },
        bannedIds: { $ne: me },
      },
      {
        $push: { members: { memberId: me, role: "MEMBER", joinedAt: now } },
        $set: { updatedAt: now },
      } as never,
    );
    if (done.modifiedCount === 0) throw cercleFull();
    await this.mongo.db.cercleChannels.raw.updateMany(
      { cercleId: cercle._id },
      {
        $set: { [`reads.${me}`]: now },
      } as never,
    );
    await this.emit(await this.open(cercle._id), "members");
    return this.view(cercle._id);
  }

  // Joins a public Cercle from the Explorer. A private one needs its link.
  async join(id: string) {
    const cercle = await this.open(id);
    if (cercle.visibility !== "PUBLIC") throw notFound();
    return this.enter(cercle);
  }

  private async byToken(token: string) {
    const now = this.ports.now();
    const found = await this.mongo.db.cercles.findFirst({
      "invites.tokenHash": hashToken(token),
      closedAt: null,
    });
    const invite = found?.invites.find((i) => i.tokenHash === hashToken(token));
    if (!found || !invite || invite.expiresAt.getTime() <= now.getTime()) {
      throw invalidInvite();
    }
    return found;
  }

  async joinByInvite(token: string) {
    return this.enter(await this.byToken(token));
  }

  async invitePreview(token: string): Promise<CercleInvitePreviewView> {
    const me = this.actor;
    const cercle = await this.byToken(token);
    if (cercle.bannedIds.includes(me)) throw suspended();
    if (cercle.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw adultsOnly();
    }
    return {
      name: cercle.name,
      description: cercle.description,
      color: cercle.color,
      adultsOnly: cercle.adultsOnly,
      memberCount: cercle.members.length,
      alreadyMember: roleOf(cercle, me) !== null,
    };
  }

  // A link anyone with a pseudo can join through, for seven days (a
  // moderator's action).
  async createInvite(id: string): Promise<CercleInviteView> {
    const cercle = await this.requireModerator(id);
    const now = this.ports.now();
    const { token, hash } = newInviteToken();
    const live = cercle.invites
      .filter((i) => i.expiresAt.getTime() > now.getTime())
      .slice(-(CERCLE_INVITES_MAX - 1));
    const expiresAt = cercleInviteExpiry(now);
    await this.mongo.as(this.actor).db.cercles.update(id, {
      invites: [...live, { tokenHash: hash, expiresAt, createdBy: this.actor }],
    });
    return { token, expiresAt };
  }

  async revokeInvites(id: string) {
    await this.requireModerator(id);
    await this.mongo.as(this.actor).db.cercles.update(id, { invites: [] });
    return true;
  }

  // Takes the member out, with the personas they invited (they pay for them).
  private async drop(cercle: CercleDocument, memberId: string, ban = false) {
    await this.mongo.db.cercles.raw.updateOne({ _id: cercle._id }, {
      $pull: { members: { memberId }, invites: { createdBy: memberId } },
      ...(ban ? { $addToSet: { bannedIds: memberId } } : {}),
    } as never);
    await this.mongo.db.cercleChannels.raw.updateMany(
      { cercleId: cercle._id },
      {
        $pull: { personas: { invitedBy: memberId }, mutedBy: memberId },
        $unset: { [`reads.${memberId}`]: "" },
      } as never,
    );
    await this.ports.leaveCalls({ cercleId: cercle._id }, memberId);
  }

  // Removes a member (a moderator, within `mayRemove`).
  async kick(id: string, memberId: string) {
    const cercle = await this.requireModerator(id);
    const target = roleOf(cercle, memberId);
    if (memberId === this.actor || target === null) throw notFound();
    if (!mayRemove(roleOf(cercle, this.actor), target)) throw notModerator();
    await this.drop(cercle, memberId);
    await this.emit(cercle, "members");
    await this.ports.events.publish(memberId, {
      type: "group",
      conversationId: id,
      what: "removed",
      memberId: this.actor,
    });
    return this.view(id);
  }

  // Suspends a member of the Cercle for good (an administrator's decision on a
  // report): out, and never back in.
  async suspend(id: string, memberId: string) {
    const cercle = await this.open(id);
    if (roleOf(cercle, memberId) === null || cercle.ownerId === memberId) {
      return false;
    }
    await this.drop(cercle, memberId, true);
    await this.emit(cercle, "members");
    await this.ports.events.publish(memberId, {
      type: "group",
      conversationId: id,
      what: "removed",
      memberId: this.actor,
    });
    return true;
  }

  // The owner promotes a member to moderator, or demotes them.
  async setRole(
    id: string,
    memberId: string,
    role: Exclude<CercleRole, "OWNER">,
  ) {
    const cercle = await this.requireOwner(id);
    if (memberId === cercle.ownerId || roleOf(cercle, memberId) === null) {
      throw notFound();
    }
    const updated = await this.mongo.as(this.actor).db.cercles.update(id, {
      members: cercle.members.map((m) =>
        m.memberId === memberId ? { ...m, role } : m,
      ),
    });
    await this.emit(updated, "members");
    return this.view(id);
  }

  // The viewer leaves. The owner cannot (a Cercle always has its owner), unless
  // alone: the last member to leave deletes the Cercle with its channels and
  // messages.
  async leave(id: string) {
    const cercle = await this.require(id);
    const me = this.actor;
    if (cercle.members.length === 1) {
      await this.ports.endCalls({ cercleId: cercle._id }, me);
      await this.erase(cercle._id);
      return true;
    }
    if (cercle.ownerId === me) throw notOwner();
    await this.drop(cercle, me);
    await this.emit(cercle, "members");
    await this.ports.events.publish(me, {
      type: "group",
      conversationId: id,
      what: "removed",
      memberId: me,
    });
    return true;
  }

  private async erase(id: string) {
    const channels = await this.mongo.db.cercleChannels.findMany({
      filter: { cercleId: id },
      limit: 100,
    });
    const ids = channels.map((c) => c._id);
    await Promise.all([
      this.mongo.db.directMessages.raw.deleteMany({
        conversationId: { $in: ids },
      }),
      this.mongo.db.groupMemories.raw.deleteMany({ groupId: { $in: ids } }),
      this.mongo.db.callTranscripts.raw.deleteMany({
        conversationId: { $in: ids },
      }),
      this.mongo.db.cercleChannels.raw.deleteMany({ cercleId: id }),
      this.mongo.db.cercles.raw.deleteOne({ _id: id }),
    ]);
  }

  // An administrator closes a Cercle: its members lose it, nothing is erased.
  async close(id: string) {
    const cercle = await this.open(id);
    await this.mongo.db.cercles.raw.updateOne({ _id: id }, {
      $set: { closedAt: this.ports.now() },
    } as never);
    await this.emit(cercle, "removed");
    await this.ports.endCalls({ cercleId: id }, this.actor);
    return true;
  }

  // ---- channels

  private channelView(
    c: CercleChannelDocument,
    unread: number,
  ): CercleChannelView {
    return {
      id: c._id,
      cercleId: c.cercleId,
      name: c.name,
      topic: c.topic,
      lastMessageId: c.lastMessageId,
      lastMessageAt: c.lastMessageAt,
      unreadCount: unread,
      muted: c.mutedBy.includes(this.actor),
      ephemeral: c.ephemeral,
    };
  }

  async channels(cercleId: string): Promise<CercleChannelView[]> {
    await this.require(cercleId);
    const found = await this.mongo.db.cercleChannels.findMany({
      filter: { cercleId },
      sort: { _id: 1 },
      limit: CERCLE_CHANNELS_MAX,
    });
    return Promise.all(
      found.map(async (c) =>
        this.channelView(c, await this.unreadOf(c, this.actor)),
      ),
    );
  }

  async channel(id: string) {
    const { channel } = await this.requireChannel(id);
    return this.channelView(channel, await this.unreadOf(channel, this.actor));
  }

  async createChannel(
    cercleId: string,
    input: { name: string; topic?: string | null },
  ) {
    const cercle = await this.requireModerator(cercleId);
    const name = cleanChannelName(input.name);
    if (name === "") throw emptyName();
    const count = await this.mongo.db.cercleChannels.count({ cercleId });
    if (count >= CERCLE_CHANNELS_MAX) throw channelLimit();
    const now = this.ports.now();
    const created = await this.mongo.as(this.actor).db.cercleChannels.create({
      _id: new ObjectId().toHexString(),
      cercleId,
      name,
      topic: cleanName(input.topic ?? ""),
      reads: Object.fromEntries(cercle.members.map((m) => [m.memberId, now])),
    });
    await this.emit(cercle, "updated");
    return this.channelView(created, 0);
  }

  async updateChannel(
    id: string,
    input: { name?: string | null; topic?: string | null },
  ) {
    const { channel, cercle } = await this.requireChannel(id);
    if (!isModerator(roleOf(cercle, this.actor))) throw notModerator();
    const patch: { name?: string; topic?: string } = {};
    if (input.name != null) {
      const name = cleanChannelName(input.name);
      if (name === "") throw emptyName();
      patch.name = name;
    }
    if (input.topic != null) patch.topic = cleanName(input.topic);
    const updated =
      Object.keys(patch).length === 0
        ? channel
        : await this.mongo.as(this.actor).db.cercleChannels.update(id, patch);
    await this.emit(cercle, "updated");
    return this.channelView(updated, await this.unreadOf(updated, this.actor));
  }

  // Deletes a channel with its messages; a Cercle keeps at least one.
  async deleteChannel(id: string) {
    const { channel, cercle } = await this.requireChannel(id);
    if (!isModerator(roleOf(cercle, this.actor))) throw notModerator();
    if (
      (await this.mongo.db.cercleChannels.count({ cercleId: cercle._id })) <= 1
    ) {
      throw lastChannel();
    }
    await this.ports.endCalls({ conversationId: channel._id }, this.actor);
    await Promise.all([
      this.mongo.db.directMessages.raw.deleteMany({
        conversationId: channel._id,
      }),
      this.mongo.db.groupMemories.raw.deleteMany({ groupId: channel._id }),
      this.mongo.db.callTranscripts.raw.deleteMany({
        conversationId: channel._id,
      }),
      this.mongo.db.cercleChannels.raw.deleteOne({ _id: channel._id }),
    ]);
    await this.emit(cercle, "updated");
    return true;
  }

  async markChannelRead(id: string) {
    const { channel } = await this.requireChannel(id);
    await this.mongo.db.cercleChannels.raw.updateOne({ _id: channel._id }, {
      $set: { [`reads.${this.actor}`]: this.ports.now() },
    } as never);
    return this.channel(id);
  }

  async muteChannel(id: string, muted: boolean) {
    const { channel } = await this.requireChannel(id);
    await this.mongo.db.cercleChannels.raw.updateOne(
      { _id: channel._id },
      (muted
        ? { $addToSet: { mutedBy: this.actor } }
        : { $pull: { mutedBy: this.actor } }) as never,
    );
    return this.channel(id);
  }
}
