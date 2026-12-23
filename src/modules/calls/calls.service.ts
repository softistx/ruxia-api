import { InvalidCursorError, isObjectIdString } from "@softistx/mongo";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { CallStartLimit } from "../../limits/ports";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import type { NoticePort } from "../notifications";
import type { DirectEvents } from "../social/direct.events";
import type { SocialGraph } from "../social/services/graph.service";
import { pairKey } from "../social/social.rules";
import type { ProfileView } from "../social/social.utils";
import { type WavixPorts, WavixUnavailable } from "../voice/voice.wavix";
import { AGENT_USER } from "./calls.assistant.utils";
import {
  callBusy,
  callEnded,
  callNotActive,
  callNotFound,
  callNotRinging,
  callsInvalidCursor,
  callsUnavailable,
  limitedStart,
  shareTaken,
} from "./calls.errors";
import type { CallDocument, CallKind } from "./calls.model";
import {
  CALL_MAX_KBPS,
  callEndsAt,
  isParty,
  participantsOf,
  peerIdOf,
  ringExpired,
  roomOf,
  screenOf,
  shareClaim,
  shareStop,
} from "./calls.rules";
import type { CallSummaryQueue } from "./calls.summary.worker";
import { stopTranscriber } from "./calls.transcription.utils";
import {
  type CallChange,
  markMissed,
  moveFrom,
  noticeMissed,
  publishCall,
  withdrawIncoming,
} from "./calls.utils";

// What a party needs to join a call's room: the relay address, one token per
// transport, who they are in the room and who the other party is.
export type CallJoinView = {
  call: CallDocument;
  room: string;
  url: string;
  user: string;
  peerUser: string;
  screenUser: string;
  peerScreenUser: string;
  peer: ProfileView;
  token: { webtransport: string; websocket: string };
  expiresAt: Date;
};

export type CallsPorts = {
  mongo: Pick<AppMongo, "as" | "db">;
  wavix: WavixPorts;
  graph: Pick<SocialGraph, "blocked" | "cards">;
  events: DirectEvents;
  notices: NoticePort;
  // Told when a transcribed call ends.
  summaries: CallSummaryQueue;
  // Counts a call start against the member's limit (throws `Throttled`).
  limit: (viewerId: string) => CallStartLimit;
  now: () => Date;
};

const LIVE = ["RINGING", "ACTIVE"] as const;

// The signalling of person-to-person calls, for one request: only friends ring
// each other, one call at a time per member, answered, declined or ended by
// the parties. The media is the Wavix relay's (tokens minted here).
export class CallsService {
  constructor(
    private readonly ports: CallsPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("calls: needs a viewer");
    return this.viewer.id;
  }

  private get calls() {
    return this.ports.mongo.as(this.me).db.calls;
  }

  // Rings a friend. Refusals: 404 `calls.errors.not-found` (not a friend, a
  // blocked pair, oneself); 409 `calls.errors.busy` (either party is in a
  // ringing or active call); 503 `calls.errors.unavailable`.
  async start(memberId: string, kind: CallKind): Promise<CallJoinView> {
    const me = this.me;
    await limitedStart(this.ports.limit(me));
    if (memberId === me) throw callNotFound();
    const friendship = await this.ports.mongo.db.friendships.findById(
      pairKey(me, memberId),
    );
    if (
      friendship?.status !== "ACCEPTED" ||
      (await this.ports.graph.blocked(me, memberId))
    )
      throw callNotFound();
    await this.settle([me, memberId]);
    const busy = await this.ports.mongo.db.calls.findFirst({
      state: { $in: [...LIVE] },
      $or: [
        { callerId: { $in: [me, memberId] } },
        { calleeId: { $in: [me, memberId] } },
      ],
    });
    if (busy) throw callBusy();
    // Nor while either of them is in a group call.
    const inRoom = await this.ports.mongo.db.callRooms.findFirst({
      state: "OPEN",
      present: { $in: [me, memberId] },
    });
    if (inRoom) throw callBusy();
    const call = await this.calls.create({
      callerId: me,
      calleeId: memberId,
      kind,
      state: "RINGING",
    });
    let join: CallJoinView;
    try {
      join = await this.join(call);
    } catch (error) {
      await this.calls.update(call._id, {
        state: "CANCELLED",
        endReason: "CANCELLED",
        endedAt: this.ports.now(),
      });
      throw error;
    }
    await this.emit(call, "ringing");
    await this.ports.notices.publish({
      type: "call-incoming",
      to: memberId,
      from: me,
      callId: String(call._id),
      kind,
    });
    return join;
  }

  // The callee takes the call: it becomes ACTIVE and they get the tokens.
  async answer(callId: string): Promise<CallJoinView> {
    const call = await this.ringingFor(callId, "callee");
    const answered = await moveFrom(this.ports, call, "RINGING", {
      state: "ACTIVE",
      answeredAt: this.ports.now(),
    });
    if (!answered) throw callNotRinging();
    const join = await this.join(answered);
    await this.emit(answered, "answered");
    await withdrawIncoming(this.ports, answered);
    return join;
  }

  // The callee refuses a ringing call.
  async decline(callId: string): Promise<CallDocument> {
    const call = await this.ringingFor(callId, "callee");
    return this.close(call, "DECLINED", "DECLINED", "declined");
  }

  // Either party leaves. The caller gives up a ringing call (CANCELLED), the
  // callee refuses it (DECLINED), an active call ends (ENDED). A call that is
  // already over is answered as it is.
  async end(callId: string): Promise<CallDocument> {
    const call = await this.find(callId);
    if (call.state === "RINGING") {
      return call.callerId === this.me
        ? this.close(call, "CANCELLED", "CANCELLED", "cancelled")
        : this.close(call, "DECLINED", "DECLINED", "declined");
    }
    if (call.state === "ACTIVE")
      return this.close(call, "ENDED", "HANGUP", "ended");
    return call;
  }

  // Claims the call's one screen share: 409 `share-taken` while the other
  // party shares, unless `replace`. Sharing already changes nothing.
  async startShare(callId: string, replace: boolean): Promise<CallDocument> {
    const call = await this.find(callId);
    if (!this.claimsShare(call, replace)) return call;
    const me = this.me;
    const now = this.ports.now();
    const done = await this.ports.mongo.db.calls.raw.updateOne(
      {
        _id: call._id,
        state: "ACTIVE",
        sharerId: replace ? { $ne: me } : null,
      },
      { $set: { sharerId: me, sharingSince: now, updatedAt: now } },
    );
    const current = await this.find(callId);
    if (done.modifiedCount > 0) await this.emit(current, "share");
    // Somebody got there first: the same rules say why.
    else if (this.claimsShare(current, replace)) throw shareTaken();
    return current;
  }

  // Ends the viewer's own share; anything else is answered as it is.
  async stopShare(callId: string): Promise<CallDocument> {
    const call = await this.find(callId);
    if (shareStop(call.sharerId, this.me, false) !== "stop") return call;
    const done = await this.ports.mongo.db.calls.raw.updateOne(
      { _id: call._id, sharerId: this.me },
      {
        $set: { updatedAt: this.ports.now() },
        $unset: { sharerId: "", sharingSince: "" },
      },
    );
    const current = await this.find(callId);
    if (done.modifiedCount > 0) await this.emit(current, "share");
    return current;
  }

  // Fresh tokens to reconnect to an active call (or, for the caller, to a call
  // still ringing). 409 `not-active` for the callee of a ringing call; 410
  // `ended` for a call that is over.
  async token(callId: string): Promise<CallJoinView> {
    const call = await this.find(callId);
    if (call.state === "ACTIVE") return this.join(call);
    if (call.state === "RINGING") {
      if (call.callerId === this.me) return this.join(call);
      throw callNotActive();
    }
    throw callEnded();
  }

  // One of the member's calls (either side); anything else is 404.
  async find(callId: string): Promise<CallDocument> {
    if (!isObjectIdString(callId)) throw callNotFound();
    const found = await this.ports.mongo.db.calls.findById(callId);
    if (!found || !isParty(found, this.me)) throw callNotFound();
    return this.expire(found);
  }

  // The member's calls, as caller or callee, newest first (a ringing call that
  // rang its time reads MISSED).
  async history(args: { first?: number | null; after?: string | null }) {
    const me = this.me;
    await this.settle([me]);
    const filter = { $or: [{ callerId: me }, { calleeId: me }] };
    const { calls } = this.ports.mongo.db;
    try {
      const [page, total] = await Promise.all([
        calls.paginateByCursor({
          filter,
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: cursorScopeOf("calls", [me]),
        }),
        calls.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw callsInvalidCursor();
      throw error;
    }
  }

  // The member's ringing or active call, or null.
  async active(): Promise<CallDocument | null> {
    const me = this.me;
    await this.settle([me]);
    const found = await this.ports.mongo.db.calls.findFirst({
      state: { $in: [...LIVE] },
      $or: [{ callerId: me }, { calleeId: me }],
    });
    return found ?? null;
  }

  // The other party of a call, as the member sees them.
  async peerOf(call: CallDocument): Promise<ProfileView> {
    const peerId = peerIdOf(call, this.me);
    const [card] = await this.ports.graph.cards(this.me, [peerId]);
    if (!card) throw callNotFound();
    return card;
  }

  // The call as its callee or caller, still ringing (404 for the wrong side,
  // 409 `not-ringing` for a call that is not ringing any more).
  private async ringingFor(callId: string, side: "callee") {
    const call = await this.find(callId);
    if (side === "callee" && call.calleeId !== this.me) throw callNotFound();
    if (call.state !== "RINGING") throw callNotRinging();
    return call;
  }

  // Whether there is a share to claim (false when the viewer holds it), on a
  // call in progress only.
  private claimsShare(call: CallDocument, replace: boolean): boolean {
    if (call.state === "RINGING") throw callNotActive();
    if (call.state !== "ACTIVE") throw callEnded();
    const claim = shareClaim(call.sharerId, this.me, replace);
    if (claim === "taken") throw shareTaken();
    return claim === "claim";
  }

  // Moves a call to its end state and tells both parties.
  private async close(
    call: CallDocument,
    state: "ENDED" | "DECLINED" | "CANCELLED",
    endReason: "HANGUP" | "DECLINED" | "CANCELLED",
    change: "ended" | "declined" | "cancelled",
  ) {
    const agents: string[] = [];
    const closed = await moveFrom(
      this.ports,
      call,
      call.state,
      { state, endReason, endedAt: this.ports.now() },
      (sessionId) => {
        agents.push(sessionId);
      },
    );
    if (!closed) return (await this.find(String(call._id))) ?? call;
    await this.emit(closed, change);
    for (const agent of agents) {
      await stopTranscriber(this.ports.wavix.transcriber, agent);
    }
    if (call.state === "RINGING") await withdrawIncoming(this.ports, closed);
    if (state === "CANCELLED") await noticeMissed(this.ports, closed);
    if (state === "ENDED" && closed.transcriptSentences > 0) {
      await this.ports.summaries.enqueue({
        callId: String(closed._id),
        callType: "CALL",
      });
    }
    return closed;
  }

  // A ringing call that rang its time is MISSED now (lazily, on any read).
  private async expire(call: CallDocument): Promise<CallDocument> {
    if (call.state !== "RINGING") return call;
    if (!ringExpired(call.createdAt, this.ports.now())) return call;
    return markMissed(this.ports, call);
  }

  // Misses the stale ringing calls of these members.
  private async settle(memberIds: string[]) {
    const stale = await this.ports.mongo.db.calls.findMany({
      filter: {
        state: "RINGING",
        $or: [
          { callerId: { $in: memberIds } },
          { calleeId: { $in: memberIds } },
        ],
      },
    });
    for (const call of stale) await this.expire(call);
  }

  private async emit(call: CallDocument, change: CallChange) {
    await publishCall(this.ports, call, change, this.me);
  }

  // The tokens of the viewer for this call's room: they publish their own
  // broadcast and screen, and subscribe to the other party's.
  private async join(call: CallDocument): Promise<CallJoinView> {
    const me = this.me;
    const room = roomOf(String(call._id));
    const { user, peerUser } = participantsOf(call, me);
    const screenUser = screenOf(user);
    const peerScreenUser = screenOf(peerUser);
    const { wavix } = this.ports;
    try {
      const token = await wavix.minter.mintForTransports({
        sub: user,
        room,
        pubs: [user, screenUser],
        subs: [peerUser, peerScreenUser, AGENT_USER],
        lim: { maxKbps: CALL_MAX_KBPS },
      });
      return {
        call,
        room,
        url: wavix.relayUrl(room),
        user,
        peerUser,
        screenUser,
        peerScreenUser,
        peer: await this.peerOf(call),
        token,
        expiresAt: callEndsAt(call),
      };
    } catch (error) {
      if (error instanceof WavixUnavailable) throw callsUnavailable();
      throw error;
    }
  }
}
