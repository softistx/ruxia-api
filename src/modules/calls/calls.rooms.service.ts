import {
  ConflictError,
  InvalidCursorError,
  isObjectIdString,
} from "@softistx/mongo";
import { mintRoomTokens } from "@softistx/wavix-server";
import DataLoader from "dataloader";
import { GraphQLError } from "graphql";
import type { Viewer } from "../../auth/viewer";
import type { CallStartLimit } from "../../limits/ports";
import type { Background } from "../../shared/background";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import { roleIn } from "../social/groups.utils";
import type { SocialGraph } from "../social/services/graph.service";
import type { GroupsService } from "../social/services/groups.service";
import type { ProfileView } from "../social/social.utils";
import { participantOf } from "../voice/voice.rules";
import { type WavixPorts, WavixUnavailable } from "../voice/voice.wavix";
import {
  callBusy,
  callEnded,
  callNotFound,
  callRemoved,
  callsInvalidCursor,
  callsUnavailable,
  limitedStart,
  notInCall,
  notModerator,
  roomFull,
  shareTaken,
} from "./calls.errors";
import type { CallKind } from "./calls.model";
import type { CallRoomDocument } from "./calls.rooms.model";
import {
  mayTarget,
  moderates,
  ROOM_MAX,
  roomEndsAt,
  roomKbps,
} from "./calls.rooms.rules";
import {
  audienceOf,
  closeSession,
  endRoom,
  publishRoom,
  type RoomPorts,
  takeOut,
  withoutMember,
} from "./calls.rooms.utils";
import { RING_SECONDS, screenOf, shareClaim, shareStop } from "./calls.rules";

// What a participant needs to enter a room's media.
export type CallRoomJoinView = {
  room: CallRoomDocument;
  relayRoom: string;
  url: string;
  user: string;
  screenUser: string;
  token: { webtransport: string; websocket: string };
  expiresAt: Date;
};

export type CallRoomsPorts = RoomPorts & {
  wavix: WavixPorts;
  groups: Pick<GroupsService, "require" | "load">;
  graph: Pick<SocialGraph, "cards">;
  // Counts a room start against the member's limit (throws `Throttled`).
  limit: (viewerId: string) => CallStartLimit;
  background: Pick<Background, "run">;
};

// The group calls of the viewer's groups and channels, for one request: any
// member of the conversation starts or joins (8 at most); its admins (a
// Cercle's owner and moderators) mute, remove and end for all. A conversation
// the viewer is not in, or a closed Cercle, is 404.
export class CallRoomsService {
  private readonly openRooms = new DataLoader(
    async (conversationIds: readonly string[]) => {
      const found = await this.rooms.findMany({
        filter: {
          conversationId: { $in: [...conversationIds] },
          state: "OPEN",
        },
        limit: conversationIds.length,
      });
      const byConversation = new Map(found.map((r) => [r.conversationId, r]));
      return conversationIds.map((id) => byConversation.get(id) ?? null);
    },
  );

  constructor(
    private readonly ports: CallRoomsPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("calls: needs a viewer");
    return this.viewer.id;
  }

  private get rooms() {
    return this.ports.mongo.db.callRooms;
  }

  // Starts the conversation's call, or joins the one already open.
  async start(
    conversationId: string,
    kind: CallKind,
  ): Promise<CallRoomJoinView> {
    const group = await this.ports.groups.require(conversationId);
    const open = await this.openOf(conversationId);
    if (open) return this.enter(open);
    const me = this.me;
    await limitedStart(this.ports.limit(me));
    await this.requireFree();
    const now = this.ports.now();
    let room: CallRoomDocument;
    try {
      room = await this.rooms.create({
        conversationId,
        cercleId: group.cercleId,
        kind,
        startedBy: me,
        present: [me],
        seen: { [me]: now },
        attendees: [{ memberId: me, firstJoinedAt: now }],
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // Somebody else started it meanwhile.
      const theirs = await this.openOf(conversationId);
      if (!theirs) throw error;
      return this.enter(theirs);
    }
    let join: CallRoomJoinView;
    try {
      join = await this.credentials(room);
    } catch (error) {
      await endRoom(this.ports, room, "ENDED_FOR_ALL", me);
      throw error;
    }
    await publishRoom(this.ports, room, "started", me);
    this.ports.background.run("group call notices", () => this.announce(room));
    return join;
  }

  // Joins an open room, or renews the tokens of someone already in it.
  async join(roomId: string): Promise<CallRoomJoinView> {
    return this.enter(await this.find(roomId));
  }

  // Leaves; the last one out ends the room. Leaving twice is fine.
  async leave(roomId: string): Promise<CallRoomDocument> {
    const room = await this.find(roomId);
    if (!(await takeOut(this.ports, room, this.me))) return this.reread(room);
    await publishRoom(this.ports, room, "left", this.me);
    await endRoom(this.ports, room, "EMPTY", null);
    return this.reread(room);
  }

  // Says the viewer is still in (else dropped after 90 seconds).
  async ping(roomId: string): Promise<CallRoomDocument> {
    const room = await this.find(roomId);
    if (room.state === "ENDED") throw callEnded();
    if (room.removedIds.includes(this.me)) throw callRemoved();
    const done = await this.rooms.raw.updateOne(
      { _id: room._id, state: "OPEN", present: this.me },
      { $set: { [`seen.${this.me}`]: this.ports.now() } },
    );
    if (done.matchedCount === 0) throw notInCall();
    return this.reread(room);
  }

  // Asks a participant's client to mute itself (it may unmute).
  async mute(roomId: string, memberId: string): Promise<CallRoomDocument> {
    const room = await this.moderated(roomId, memberId);
    await publishRoom(this.ports, room, "muted", memberId, [memberId]);
    return room;
  }

  // Puts a participant out, for good: they cannot come back to this room.
  async remove(roomId: string, memberId: string): Promise<CallRoomDocument> {
    const room = await this.moderated(roomId, memberId);
    await this.rooms.raw.updateOne({ _id: room._id, state: "OPEN" }, [
      {
        $set: {
          ...withoutMember(memberId),
          removedIds: { $setUnion: ["$removedIds", [memberId]] },
          updatedAt: this.ports.now(),
        },
      },
    ]);
    await closeSession(this.ports, String(room._id), memberId);
    await publishRoom(this.ports, room, "removed", memberId);
    if (room.assistantBy === memberId) {
      await publishRoom(this.ports, room, "assistant", memberId);
    }
    await endRoom(this.ports, room, "EMPTY", null);
    return this.reread(room);
  }

  // Claims the room's one screen share: 409 `share-taken` while another
  // participant shares, unless `replace`. Sharing already changes nothing.
  async startShare(
    roomId: string,
    replace: boolean,
  ): Promise<CallRoomDocument> {
    const room = await this.find(roomId);
    if (!this.claimsShare(room, replace)) return room;
    const me = this.me;
    const now = this.ports.now();
    const done = await this.rooms.raw.updateOne(
      {
        _id: room._id,
        state: "OPEN",
        present: me,
        sharerId: replace ? { $ne: me } : null,
      },
      { $set: { sharerId: me, sharingSince: now, updatedAt: now } },
    );
    const current = await this.reread(room);
    if (done.modifiedCount > 0) {
      await publishRoom(this.ports, current, "share", me);
    }
    // Somebody got there first: the same rules say why.
    else if (this.claimsShare(current, replace)) throw shareTaken();
    return current;
  }

  // Ends the viewer's share, or anyone's for a moderator (403 `not-moderator`
  // otherwise); with nobody sharing, the room is answered as it is.
  async stopShare(roomId: string): Promise<CallRoomDocument> {
    const room = await this.find(roomId);
    const me = this.me;
    const { sharerId } = room;
    const moderator = sharerId !== me && (await this.canModerate(room));
    const stop = shareStop(sharerId, me, moderator);
    if (stop === "refused") throw notModerator();
    if (stop === "none") return room;
    const done = await this.rooms.raw.updateOne(
      { _id: room._id, sharerId },
      {
        $set: { updatedAt: this.ports.now() },
        $unset: { sharerId: "", sharingSince: "" },
      },
    );
    if (done.modifiedCount > 0) {
      await publishRoom(this.ports, room, "share", me);
    }
    return this.reread(room);
  }

  // Ends the call for everyone.
  async end(roomId: string): Promise<CallRoomDocument> {
    const room = await this.find(roomId);
    await this.requireModerator(room);
    await endRoom(this.ports, room, "ENDED_FOR_ALL", this.me);
    return this.reread(room);
  }

  // The conversation's open room, or null. The caller checked the membership
  // (a group view, or `groups.require`).
  async openOf(conversationId: string): Promise<CallRoomDocument | null> {
    const found = await this.rooms.findFirst({
      conversationId,
      state: "OPEN",
    });
    return found ?? null;
  }

  // `openOf` for `Group.callRoom`: one read for the groups of one request.
  shownIn(conversationId: string): Promise<CallRoomDocument | null> {
    return this.openRooms.load(conversationId);
  }

  // The conversation's calls, newest first.
  async history(
    conversationId: string,
    args: { first?: number | null; after?: string | null },
  ) {
    await this.ports.groups.require(conversationId);
    const filter = { conversationId };
    try {
      const [page, total] = await Promise.all([
        this.rooms.paginateByCursor({
          filter,
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: cursorScopeOf("callRooms", [conversationId, this.me]),
        }),
        this.rooms.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw callsInvalidCursor();
      throw error;
    }
  }

  // Who is in the room, as the viewer sees them.
  participantsOf(room: CallRoomDocument): Promise<ProfileView[]> {
    return this.ports.graph.cards(this.me, room.present);
  }

  async canModerate(room: CallRoomDocument): Promise<boolean> {
    const group = await this.ports.groups.load(room.conversationId);
    return group ? moderates(roleIn(group, this.me)) : false;
  }

  // A room of one of the viewer's conversations; anything else is 404.
  async find(roomId: string): Promise<CallRoomDocument> {
    if (!isObjectIdString(roomId)) throw callNotFound();
    const room = await this.rooms.findById(roomId);
    if (!room) throw callNotFound();
    try {
      await this.ports.groups.require(room.conversationId);
    } catch (error) {
      if (error instanceof GraphQLError) throw callNotFound();
      throw error;
    }
    return room;
  }

  private async reread(room: CallRoomDocument) {
    return (await this.rooms.findById(room._id)) ?? room;
  }

  // One call at a time between the 1:1 calls and the rooms: a live 1:1 call
  // (an active one, or one ringing within its time) refuses a room.
  private async requireFree() {
    const me = this.me;
    const rung = new Date(this.ports.now().getTime() - RING_SECONDS * 1000);
    const busy = await this.ports.mongo.db.calls.findFirst({
      $and: [
        { $or: [{ callerId: me }, { calleeId: me }] },
        {
          $or: [
            { state: "ACTIVE" },
            { state: "RINGING", createdAt: { $gt: rung } },
          ],
        },
      ],
    });
    if (busy) throw callBusy();
  }

  // Takes a place in the room (one conditional write holds the cap) and mints
  // the tokens.
  private async enter(room: CallRoomDocument): Promise<CallRoomJoinView> {
    if (room.state === "ENDED") throw callEnded();
    const me = this.me;
    if (room.removedIds.includes(me)) throw callRemoved();
    await this.requireFree();
    const now = this.ports.now();
    const added = await this.rooms.raw.updateOne(
      {
        _id: room._id,
        state: "OPEN",
        present: { $ne: me },
        removedIds: { $ne: me },
        [`present.${ROOM_MAX - 1}`]: { $exists: false },
      },
      {
        $push: { present: me },
        $set: { [`seen.${me}`]: now, updatedAt: now },
      },
    );
    if (added.modifiedCount === 0) await this.keepPlace(room, now);
    await this.rooms.raw.updateOne(
      { _id: room._id, "attendees.memberId": { $ne: me } },
      { $push: { attendees: { memberId: me, firstJoinedAt: now } } },
    );
    const join = await this.credentials(await this.reread(room));
    if (added.modifiedCount > 0) {
      await publishRoom(this.ports, room, "joined", me);
    }
    return join;
  }

  // No place was taken: the viewer is in already (heard from again), or the
  // room refuses them.
  private async keepPlace(room: CallRoomDocument, now: Date) {
    const me = this.me;
    const kept = await this.rooms.raw.updateOne(
      { _id: room._id, state: "OPEN", present: me },
      { $set: { [`seen.${me}`]: now } },
    );
    if (kept.matchedCount > 0) return;
    const current = await this.reread(room);
    if (current.state === "ENDED") throw callEnded();
    if (current.removedIds.includes(me)) throw callRemoved();
    throw roomFull();
  }

  // Whether there is a share to claim (false when the viewer holds it), for a
  // participant of an open room only.
  private claimsShare(room: CallRoomDocument, replace: boolean): boolean {
    if (room.state === "ENDED") throw callEnded();
    if (!room.present.includes(this.me)) throw notInCall();
    const claim = shareClaim(room.sharerId, this.me, replace);
    if (claim === "taken") throw shareTaken();
    return claim === "claim";
  }

  private async requireModerator(room: CallRoomDocument) {
    if (!(await this.canModerate(room))) throw notModerator();
  }

  // An open room where the viewer moderates and `memberId` is in.
  private async moderated(roomId: string, memberId: string) {
    const room = await this.find(roomId);
    await this.requireModerator(room);
    const cercle =
      room.cercleId === null
        ? undefined
        : await this.ports.mongo.db.cercles.findById(room.cercleId);
    const owner = cercle?.members.find((m) => m.role === "OWNER")?.memberId;
    if (!mayTarget(this.me, memberId, owner ?? null)) throw notModerator();
    if (room.state === "ENDED") throw callEnded();
    if (!room.present.includes(memberId)) throw notInCall();
    return room;
  }

  private async credentials(room: CallRoomDocument): Promise<CallRoomJoinView> {
    const { wavix } = this.ports;
    try {
      const tokens = await mintRoomTokens(wavix.minter, {
        roomId: String(room._id),
        me: this.me,
        publish: true,
        listen: "all",
        screen: true,
        listenScreens: true,
        lim: { maxKbps: roomKbps(room.kind) },
      });
      return {
        room,
        relayRoom: tokens.room,
        url: wavix.relayUrl(tokens.room),
        user: participantOf(this.me),
        screenUser: screenOf(participantOf(this.me)),
        token: {
          webtransport: tokens.webtransport,
          websocket: tokens.websocket,
        },
        expiresAt: roomEndsAt(room.createdAt),
      };
    } catch (error) {
      if (error instanceof WavixUnavailable) throw callsUnavailable();
      throw error;
    }
  }

  // The quiet notice of a started call, to every other member who did not mute
  // the conversation.
  private async announce(room: CallRoomDocument) {
    const audience = await audienceOf(this.ports.mongo, room.conversationId);
    for (const to of audience.members) {
      if (to === room.startedBy || audience.mutedBy.includes(to)) continue;
      // Stop (and do not notify) once the call is over.
      if ((await this.reread(room)).state === "ENDED") return;
      await this.ports.notices.publish({
        type: "group-call",
        to,
        from: room.startedBy,
        conversationId: room.conversationId,
        cercleId: room.cercleId,
        callId: String(room._id),
      });
    }
  }
}
