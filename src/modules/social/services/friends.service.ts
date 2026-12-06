import { ConflictError, InvalidCursorError } from "@softistx/mongo";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { cursorScopeOf, toConnection } from "../../../shared/pagination";
import {
  alreadyFriends,
  invalidCursor,
  limitedSocial,
  notFound,
  self,
} from "../social.errors";
import type { SocialPorts } from "../social.integrity";
import { normalizeHandle, pairKey, REQUESTS_CAP } from "../social.rules";
import {
  type FriendRequestView,
  otherOf,
  type ProfileView,
  type RequestDirection,
} from "../social.utils";
import type { SocialGraph } from "./graph.service";

// The viewer's friends and friend requests, for one request: the resolver ran
// the member guard first. A request needs the viewer's pseudo; an unknown
// pseudo and a blocked pair both answer `not-found`.
export class FriendsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: SocialPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  private get friendships() {
    return this.mongo.as(this.actor).db.friendships;
  }

  // A page of the viewer's friends, the most recent first.
  async list(args: {
    first?: number | null | undefined;
    after?: string | null | undefined;
  }) {
    const me = this.actor;
    const filter = {
      status: "ACCEPTED" as const,
      $or: [{ requesterId: me }, { addresseeId: me }],
    };
    try {
      const [page, total] = await Promise.all([
        this.friendships.paginateByCursor({
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: cursorScopeOf("friends", [me]),
          filter,
        }),
        this.friendships.count(filter),
      ]);
      const cards = await this.graph.cards(
        me,
        page.items.map((item) => otherOf(item, me)),
      );
      return toConnection(args.after, { ...page, items: cards }, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // The pending requests the viewer received or sent, newest first.
  async requests(direction: RequestDirection): Promise<FriendRequestView[]> {
    const me = this.actor;
    const found = await this.friendships.findMany({
      filter:
        direction === "INCOMING"
          ? { addresseeId: me, status: "PENDING" }
          : { requesterId: me, status: "PENDING" },
      sort: { createdAt: -1, _id: -1 },
      limit: REQUESTS_CAP,
    });
    const cards = await this.graph.cards(
      me,
      found.map((item) => otherOf(item, me)),
    );
    return found.flatMap((item, index) => {
      const member = cards[index];
      return member
        ? [{ id: item._id, direction, createdAt: item.createdAt, member }]
        : [];
    });
  }

  // Asks a member, by their pseudo, to be friends. When they already asked the
  // viewer, both are friends at once. Asking twice changes nothing.
  async request(rawHandle: string): Promise<ProfileView> {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    const target = await this.mongo.db.profiles.findFirst({
      handle: normalizeHandle(rawHandle),
    });
    if (!target) throw notFound();
    if (target._id === me) throw self();
    if (await this.graph.blocked(me, target._id)) throw notFound();
    await this.ask(target._id, true);
    return this.graph.card(me, target._id);
  }

  private async ask(target: string, retry: boolean): Promise<void> {
    const me = this.actor;
    const key = pairKey(me, target);
    const existing = await this.friendships.findById(key);
    if (existing) {
      if (existing.status === "ACCEPTED") throw alreadyFriends();
      if (existing.requesterId === target) {
        await this.accept(key);
        await this.ports.notices.publish({
          type: "friend-accepted",
          to: target,
          from: me,
        });
      }
      return;
    }
    try {
      await this.friendships.create({
        _id: key,
        requesterId: me,
        addresseeId: target,
        status: "PENDING",
      });
      await this.ports.notices.publish({
        type: "friend-request",
        to: target,
        from: me,
      });
    } catch (error) {
      if (!(error instanceof ConflictError) || !retry) throw error;
      await this.ask(target, false);
    }
  }

  private accept(key: string) {
    return this.friendships.update(key, {
      status: "ACCEPTED",
      acceptedAt: this.ports.now(),
    });
  }

  // Answers a request the viewer received: accepting makes both friends,
  // declining forgets the request. Any other request is `not-found`.
  async respond(id: string, accept: boolean): Promise<ProfileView> {
    const me = this.actor;
    const request = await this.friendships.findById(id);
    if (
      !request ||
      request.status !== "PENDING" ||
      request.addresseeId !== me
    ) {
      throw notFound();
    }
    if (accept) {
      await this.accept(request._id);
      await this.ports.notices.publish({
        type: "friend-accepted",
        to: request.requesterId,
        from: me,
      });
    } else await this.friendships.delete(request._id);
    return this.graph.card(me, request.requesterId);
  }

  // Withdraws a request the viewer sent and answers its id.
  async cancel(id: string): Promise<string> {
    const request = await this.friendships.findById(id);
    if (
      !request ||
      request.status !== "PENDING" ||
      request.requesterId !== this.actor
    ) {
      throw notFound();
    }
    await this.friendships.delete(request._id);
    return request._id;
  }

  // Ends a friendship and answers the friend's id.
  async remove(memberId: string): Promise<string> {
    const friendship = await this.friendships.findById(
      pairKey(this.actor, memberId),
    );
    if (!friendship || friendship.status !== "ACCEPTED") throw notFound();
    await this.friendships.delete(friendship._id);
    return memberId;
  }

  // Makes `memberId` and `otherId` friends, whatever stood between them (an
  // invitation accepted, a friend link used): a pending request is accepted, an
  // existing friendship stays, a blocked pair is left alone. `memberId` writes.
  async befriend(otherId: string, memberId: string): Promise<void> {
    if (otherId === memberId) return;
    const graph = this.graph;
    if (await graph.blocked(otherId, memberId)) return;
    const friendships = this.mongo.as(memberId).db.friendships;
    const key = pairKey(otherId, memberId);
    const existing = await friendships.findById(key);
    if (existing?.status === "ACCEPTED") return;
    const acceptedAt = this.ports.now();
    if (existing) {
      await friendships.update(key, { status: "ACCEPTED", acceptedAt });
      return;
    }
    try {
      await friendships.create({
        _id: key,
        requesterId: otherId,
        addresseeId: memberId,
        status: "ACCEPTED",
        acceptedAt,
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      await this.befriend(otherId, memberId);
    }
  }
}
