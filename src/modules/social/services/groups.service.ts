import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { groupRoleOf } from "../cercles.rules";
import type { DirectEventInput } from "../direct.events";
import { liveFilter } from "../ephemeral.rules";
import type { GroupPorts } from "../groups.integrity";
import {
  cleanName,
  GROUP_INVITES_MAX,
  GROUP_MEMBERS_MAX,
  type GroupColor,
  type GroupRole,
  inviteExpiry,
  mayLeave,
} from "../groups.rules";
import {
  type GroupInvitePreview,
  type GroupInviteView,
  type GroupMemberView,
  type GroupView,
  hashToken,
  newInviteToken,
  roleIn,
} from "../groups.utils";
import type { GroupDocument } from "../models";
import {
  adultsOnly,
  emptyName,
  groupFull,
  invalidInvite,
  lastAdmin,
  limitedSocial,
  notAdmin,
  notFound,
  notFriends,
} from "../social.errors";
import { pairKey } from "../social.rules";
import type { SocialGraph } from "./graph.service";

// A group as the services read it: `cercleId` is set when it is the channel of a
// Cercle.
export type GroupScope = GroupDocument & { cercleId: string | null };

// The viewer's private groups, for one request: the resolver ran the member
// guard first. A group belongs to its members; anyone else, and a member who
// has not confirmed being an adult for an 18+ group, gets `not-found`. Admins
// change the group and its members; any member may leave.
export class GroupsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: GroupPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The group, or the channel of a Cercle read as one (its members are the
  // Cercle's: owner and moderators are its admins), whoever asks. Undefined for
  // an unknown id and for a closed Cercle.
  async load(id: string): Promise<GroupScope | undefined> {
    const group = await this.mongo.db.groups.findById(id);
    if (group) return { ...group, cercleId: null };
    const channel = await this.mongo.db.cercleChannels.findById(id);
    if (!channel) return undefined;
    const cercle = await this.mongo.db.cercles.findById(channel.cercleId);
    if (!cercle || cercle.closedAt !== null) return undefined;
    return {
      _id: channel._id,
      name: channel.name,
      color: cercle.color,
      adultsOnly: cercle.adultsOnly,
      members: cercle.members.map((m) => ({
        memberId: m.memberId,
        role: groupRoleOf(m.role),
        joinedAt: m.joinedAt,
      })),
      personas: channel.personas,
      invites: [],
      lastMessageAt: channel.lastMessageAt,
      lastMessageId: channel.lastMessageId,
      reads: channel.reads,
      mutedBy: channel.mutedBy,
      ephemeral: channel.ephemeral,
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
      cercleId: cercle._id,
    } as unknown as GroupScope;
  }

  // Applies an update to the group or, for a channel id, to the channel (their
  // `personas`, `reads`, `mutedBy` and last message fields share one shape).
  async patch(
    id: string,
    update: Record<string, unknown>,
    where: Record<string, unknown> = {},
  ) {
    const done = await this.mongo.db.groups.raw.updateOne(
      { _id: id, ...where } as never,
      update as never,
    );
    if (done.matchedCount === 0) {
      await this.mongo.db.cercleChannels.raw.updateOne(
        { _id: id, ...where } as never,
        update as never,
      );
    }
  }

  // The group, when the viewer is one of its members (and an adult for an 18+
  // group): what every group operation starts from.
  async require(id: string): Promise<GroupScope> {
    const group = await this.load(id);
    const me = this.actor;
    if (!group || roleIn(group, me) === null) throw notFound();
    if (group.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw notFound();
    }
    return group;
  }

  async requireAdmin(id: string): Promise<GroupScope> {
    const group = await this.require(id);
    if (roleIn(group, this.actor) !== "ADMIN") throw notAdmin();
    return group;
  }

  async emit(
    group: Pick<GroupDocument, "_id" | "members">,
    what: NonNullable<DirectEventInput["what"]>,
    to: readonly string[] = group.members.map((m) => m.memberId),
  ) {
    for (const memberId of to) {
      await this.ports.events.publish(memberId, {
        type: "group",
        conversationId: group._id,
        what,
        memberId: this.actor,
      });
    }
  }

  // Members the viewer may add: friends with a pseudo who are not blocked, and
  // adults when the group is 18+.
  private async requireAddable(
    ids: readonly string[],
    adultsOnlyGroup: boolean,
  ) {
    const me = this.actor;
    const unique = [...new Set(ids)].filter((id) => id !== me);
    if (unique.length === 0) return [];
    const [friends, profiles, blocked] = await Promise.all([
      this.mongo.db.friendships.findMany({
        filter: {
          _id: { $in: unique.map((id) => pairKey(me, id)) },
          status: "ACCEPTED",
        },
      }),
      this.mongo.db.profiles.findMany({ filter: { _id: { $in: unique } } }),
      this.graph.blockedAmong(me, unique),
    ]);
    const friendKeys = new Set(friends.map((f) => f._id));
    const withProfile = new Set(profiles.map((p) => p._id));
    for (const id of unique) {
      if (
        !friendKeys.has(pairKey(me, id)) ||
        !withProfile.has(id) ||
        blocked.has(id)
      ) {
        throw notFriends();
      }
    }
    if (adultsOnlyGroup) {
      const adults = await this.ports.adults([me, ...unique]);
      if (!adults.has(me) || unique.some((id) => !adults.has(id))) {
        throw adultsOnly();
      }
    }
    return unique;
  }

  // A group made by the viewer (its first admin) with friends as members.
  async create(input: {
    name: string;
    color?: GroupColor | null;
    adultsOnly?: boolean | null;
    memberIds: readonly string[];
  }): Promise<GroupView> {
    const me = this.actor;
    await this.graph.requireProfile(me);
    const name = cleanName(input.name);
    if (name === "") throw emptyName();
    const adults = input.adultsOnly === true;
    if (adults && !(await this.ports.adults([me])).has(me)) throw adultsOnly();
    const added = await this.requireAddable(input.memberIds, adults);
    if (added.length + 1 > GROUP_MEMBERS_MAX) throw groupFull();
    const now = this.ports.now();
    const group = await this.mongo.as(me).db.groups.create({
      _id: new ObjectId().toHexString(),
      name,
      color: input.color ?? "primary",
      adultsOnly: adults,
      members: [
        { memberId: me, role: "ADMIN", joinedAt: now },
        ...added.map((memberId) => ({
          memberId,
          role: "MEMBER" as const,
          joinedAt: now,
        })),
      ],
      reads: Object.fromEntries([me, ...added].map((id) => [id, now])),
    });
    await this.emit(group, "created");
    return this.view(group._id);
  }

  async get(id: string) {
    await this.require(id);
    return this.view(id);
  }

  // The viewer's groups, the latest activity first.
  async list(): Promise<GroupView[]> {
    const me = this.actor;
    const found = await this.mongo.db.groups.findMany({
      filter: { "members.memberId": me },
      sort: { lastMessageAt: -1, _id: -1 },
      limit: 200,
    });
    const adults = found.some((g) => g.adultsOnly)
      ? await this.ports.adults([me])
      : new Set<string>();
    return this.views(found.filter((g) => !g.adultsOnly || adults.has(me)));
  }

  async view(id: string): Promise<GroupView> {
    const group = await this.mongo.db.groups.findById(id);
    if (!group) throw notFound();
    const [view] = await this.views([group]);
    if (!view) throw notFound();
    return view;
  }

  private async views(groups: readonly GroupDocument[]): Promise<GroupView[]> {
    const me = this.actor;
    const unread = await Promise.all(
      groups.map((g) =>
        this.mongo.db.directMessages.count({
          conversationId: g._id,
          senderId: { $ne: me },
          deletedAt: null,
          ...liveFilter(this.ports.now()),
          ...(g.reads[me] ? { createdAt: { $gt: g.reads[me] } } : {}),
        }),
      ),
    );
    return groups.map((g, i) => ({
      id: g._id,
      name: g.name,
      color: g.color,
      adultsOnly: g.adultsOnly,
      memberCount: g.members.length,
      myRole: roleIn(g, me) ?? "MEMBER",
      lastMessageId: g.lastMessageId,
      lastMessageAt: g.lastMessageAt,
      unreadCount: unread[i] ?? 0,
      muted: g.mutedBy.includes(me),
      ephemeral: g.ephemeral,
    }));
  }

  // The group's members with their cards, admins first.
  async members(id: string): Promise<GroupMemberView[]> {
    const group = await this.require(id);
    const cards = await this.graph.cards(
      this.actor,
      group.members.map((m) => m.memberId),
      undefined,
      "participants",
    );
    return group.members
      .map((m, i) => ({
        member: cards[i] as GroupMemberView["member"],
        role: m.role,
        joinedAt: m.joinedAt,
      }))
      .sort(
        (a, b) =>
          Number(b.role === "ADMIN") - Number(a.role === "ADMIN") ||
          a.joinedAt.getTime() - b.joinedAt.getTime(),
      );
  }

  // Renames the group, changes its colour, or turns on 18+ (only when every
  // member confirmed being an adult; it never turns off).
  async update(
    id: string,
    input: {
      name?: string | null;
      color?: GroupColor | null;
      adultsOnly?: boolean | null;
    },
  ) {
    const group = await this.requireAdmin(id);
    const patch: Partial<Pick<GroupDocument, "name" | "color" | "adultsOnly">> =
      {};
    if (input.name != null) {
      const name = cleanName(input.name);
      if (name === "") throw emptyName();
      patch.name = name;
    }
    if (input.color != null) patch.color = input.color;
    if (input.adultsOnly === true && !group.adultsOnly) {
      const adults = await this.ports.adults(
        group.members.map((m) => m.memberId),
      );
      if (group.members.some((m) => !adults.has(m.memberId))) {
        throw adultsOnly();
      }
      patch.adultsOnly = true;
    }
    const updated =
      Object.keys(patch).length === 0
        ? group
        : await this.mongo.as(this.actor).db.groups.update(id, patch);
    await this.emit(updated, "updated");
    return this.view(id);
  }

  // Adds friends of the viewer: an admin's action.
  async addMembers(id: string, memberIds: readonly string[]) {
    const group = await this.requireAdmin(id);
    const fresh = (
      await this.requireAddable(memberIds, group.adultsOnly)
    ).filter((m) => roleIn(group, m) === null);
    if (group.members.length + fresh.length > GROUP_MEMBERS_MAX) {
      throw groupFull();
    }
    if (fresh.length > 0) {
      const now = this.ports.now();
      const done = await this.mongo.db.groups.raw.updateOne(
        {
          _id: group._id,
          [`members.${GROUP_MEMBERS_MAX - fresh.length}`]: { $exists: false },
          "members.memberId": { $nin: fresh },
        },
        {
          $push: {
            members: {
              $each: fresh.map((memberId) => ({
                memberId,
                role: "MEMBER" as const,
                joinedAt: now,
              })),
            },
          },
          $set: {
            updatedAt: now,
            ...Object.fromEntries(fresh.map((m) => [`reads.${m}`, now])),
          },
        } as never,
      );
      if (done.modifiedCount === 0) throw groupFull();
    }
    const after = await this.require(id);
    await this.emit(after, "members");
    return this.view(id);
  }

  // Removes a member: an admin's action (one leaves through `leave`).
  async removeMember(id: string, memberId: string) {
    const group = await this.requireAdmin(id);
    if (memberId === this.actor || roleIn(group, memberId) === null) {
      throw notFound();
    }
    await this.drop(group, memberId);
    await this.ports.leaveCalls({ conversationId: id }, memberId);
    await this.emit(group, "members");
    return this.view(id);
  }

  // Takes the member out, with the personas they invited (they pay for them).
  private async drop(group: GroupDocument, memberId: string) {
    await this.mongo.db.groups.raw.updateOne({ _id: group._id }, {
      $pull: {
        members: { memberId },
        personas: { invitedBy: memberId },
        invites: { createdBy: memberId },
      },
      $unset: { [`reads.${memberId}`]: "" },
    } as never);
    await this.mongo.db.groups.raw.updateOne({ _id: group._id }, {
      $pull: { mutedBy: memberId },
    } as never);
  }

  async setRole(id: string, memberId: string, role: GroupRole) {
    const group = await this.requireAdmin(id);
    if (roleIn(group, memberId) === null) throw notFound();
    const members = group.members.map((m) =>
      m.memberId === memberId ? { ...m, role } : m,
    );
    if (!members.some((m) => m.role === "ADMIN")) throw lastAdmin();
    const updated = await this.mongo
      .as(this.actor)
      .db.groups.update(id, { members });
    await this.emit(updated, "members");
    return this.view(id);
  }

  // The viewer leaves. The only admin hands the group over first; the last
  // member to leave deletes the group with its messages.
  async leave(id: string) {
    const group = await this.require(id);
    const me = this.actor;
    if (!mayLeave(group.members, me)) throw lastAdmin();
    if (group.members.length === 1) {
      await this.ports.leaveCalls({ conversationId: id }, me);
      await Promise.all([
        this.mongo.db.directMessages.raw.deleteMany({ conversationId: id }),
        this.mongo.db.groupMemories.raw.deleteMany({ groupId: id }),
        this.mongo.db.callTranscripts.raw.deleteMany({ conversationId: id }),
        this.mongo.db.groups.raw.deleteOne({ _id: id }),
      ]);
      return true;
    }
    await this.drop(group, me);
    await this.ports.leaveCalls({ conversationId: id }, me);
    await this.emit(group, "members");
    await this.ports.events.publish(me, {
      type: "group",
      conversationId: id,
      what: "removed",
      memberId: me,
    });
    return true;
  }

  // A link anyone with a pseudo can join through, for seven days.
  async createInvite(id: string): Promise<GroupInviteView> {
    const group = await this.requireAdmin(id);
    const now = this.ports.now();
    const { token, hash } = newInviteToken();
    const live = group.invites
      .filter((i) => i.expiresAt.getTime() > now.getTime())
      .slice(-(GROUP_INVITES_MAX - 1));
    const expiresAt = inviteExpiry(now);
    await this.mongo.as(this.actor).db.groups.update(id, {
      invites: [...live, { tokenHash: hash, expiresAt, createdBy: this.actor }],
    });
    return { token, expiresAt };
  }

  async revokeInvites(id: string) {
    await this.requireAdmin(id);
    await this.mongo.as(this.actor).db.groups.update(id, { invites: [] });
    return true;
  }

  private async byToken(token: string) {
    const now = this.ports.now();
    const found = await this.mongo.db.groups.findFirst({
      "invites.tokenHash": hashToken(token),
    });
    const invite = found?.invites.find((i) => i.tokenHash === hashToken(token));
    if (!found || !invite || invite.expiresAt.getTime() <= now.getTime()) {
      throw invalidInvite();
    }
    return found;
  }

  // What a link shows before joining (the name of an 18+ group only to an
  // adult).
  async invitePreview(token: string): Promise<GroupInvitePreview> {
    const me = this.actor;
    const group = await this.byToken(token);
    if (group.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw adultsOnly();
    }
    return {
      name: group.name,
      color: group.color,
      adultsOnly: group.adultsOnly,
      memberCount: group.members.length,
      alreadyMember: roleIn(group, me) !== null,
    };
  }

  // Joins through a link: a pseudo is needed, an 18+ group needs an adult.
  async join(token: string): Promise<GroupView> {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    const group = await this.byToken(token);
    if (roleIn(group, me) !== null) return this.view(group._id);
    if (group.adultsOnly && !(await this.ports.adults([me])).has(me)) {
      throw adultsOnly();
    }
    const now = this.ports.now();
    const done = await this.mongo.db.groups.raw.updateOne(
      {
        _id: group._id,
        [`members.${GROUP_MEMBERS_MAX - 1}`]: { $exists: false },
        "members.memberId": { $ne: me },
      },
      {
        $push: { members: { memberId: me, role: "MEMBER", joinedAt: now } },
        $set: { [`reads.${me}`]: now, updatedAt: now },
      } as never,
    );
    if (done.modifiedCount === 0) throw groupFull();
    const after = await this.require(group._id);
    await this.emit(after, "members");
    return this.view(group._id);
  }

  async markRead(id: string) {
    const group = await this.require(id);
    await this.mongo.db.groups.raw.updateOne({ _id: group._id }, {
      $set: { [`reads.${this.actor}`]: this.ports.now() },
    } as never);
    return this.view(id);
  }

  async mute(id: string, muted: boolean) {
    const group = await this.require(id);
    await this.mongo.db.groups.raw.updateOne(
      { _id: group._id },
      (muted
        ? { $addToSet: { mutedBy: this.actor } }
        : { $pull: { mutedBy: this.actor } }) as never,
    );
    return this.view(id);
  }
}
