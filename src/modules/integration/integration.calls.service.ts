import {
  ConflictError,
  InvalidCursorError,
  isObjectIdString,
} from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import type { CallKind } from "../calls/calls.model";
import { type WavixPorts, WavixUnavailable } from "../voice/voice.wavix";
import {
  floorMedia,
  isHost,
  MAX_FLOOR,
  mutedMedia,
  planGrant,
} from "./integration.calls.floor.rules";
import type { CallLiveEvents } from "./integration.calls.live";
import type { LiveAccess } from "./integration.calls.live.access";
import {
  endedLive,
  floorLive,
  handLive,
  muteLive,
  rosterLive,
  tellLive,
} from "./integration.calls.live.events";
import type {
  IntegrationCallDocument,
  IntegrationCallMode,
  IntegrationCallParticipant,
  IntegrationCallRole,
} from "./integration.calls.model";
import { openSession } from "./integration.calls.presence.rules";
import type { RelayAdmin } from "./integration.calls.relay";
import {
  addedParticipants,
  type CallMedia,
  expired,
  INTEGRATION_CALL_MAX_KBPS,
  joinGrant,
  normalParticipants,
  participantKey,
  removedKeys,
  roomOf,
} from "./integration.calls.rules";
import {
  callEnded,
  callNotFound,
  callsUnavailable,
  floorFull,
  floorRefusal,
  invalidCallPeople,
  invalidClassParticipants,
  invalidCursor,
  invalidFloorMedia,
  invalidParticipants,
  lastHost,
  notClassCall,
  notHost,
  notParticipant,
} from "./integration.errors";
import type { IntegrationViewer } from "./integration.service";
import { recordScope } from "./integration.utils";
import {
  callEndedEvent,
  callJoinedEvent,
  callLeftEvent,
} from "./integration.webhook.events";
import type { WebhookEvents } from "./integration.webhook.publisher";

export type CreateCallInput = {
  namespace: string;
  ref: string;
  kind: CallKind;
  // MEETING when left out.
  mode?: IntegrationCallMode | null;
  // A chat tied to the call; false when left out.
  chat?: boolean | null;
  participants: CallParticipantInput[];
};

export type CallParticipantInput = {
  iss: string;
  sub: string;
  displayName: string;
  role: IntegrationCallRole;
};

// What a participant needs to join the room: the relay address without a
// token, one token per transport, who they are in the room and who the others
// are.
export type IntegrationCallJoinView = {
  url: string;
  room: string;
  user: string;
  peerUsers: string[];
  // What this participant may send: nothing for a class GUEST.
  publish: CallMedia[];
  // The broadcast of their screen share, for a class HOST.
  screenUser: string | null;
  token: { webtransport: string; websocket: string };
  expiresAt: Date;
  // The call's live stream (hands, floor, mute, roster, end) for this person.
  live: { url: string; token: string; expiresAt: Date };
};

type Ports = {
  mongo: Pick<AppMongo, "db">;
  wavix: WavixPorts;
  // Tells the consumer (`call.joined`, `call.left`, `call.ended`), after the change.
  events: WebhookEvents;
  // The call's live stream: its events, the token and address it is read at.
  live: CallLiveEvents;
  access: LiveAccess;
  // Ends a participant's relay sessions (floor taken back, person removed).
  relay: RelayAdmin;
  // Whether the relay tells us its sessions (`WAVIX_RELAY_EVENTS_KEYS`): then
  // `call.joined` / `call.left` come from them, one per session; otherwise
  // `call.joined` is a person's first join (a token minted) and nothing else.
  relayEvents: boolean;
  warn: (message: string) => void;
  // The most people a CLASS holds (the config, 1 to 250).
  classMax: number;
  now: () => Date;
};

type Person = { iss: string; sub: string };

const isDuplicate = (error: unknown) =>
  error instanceof ConflictError ||
  (error as { code?: unknown } | null)?.code === 11000;

// The calls of a consumer app's users, for one request: the app's own
// (`appId` from the key, never from the request), within its namespaces. The
// media is the Wavix relay's (tokens minted here, one per participant).
export class IntegrationCallsService {
  constructor(private readonly ports: Ports) {}

  private get calls() {
    return this.ports.mongo.db.integrationCalls;
  }

  // Makes a call, or answers the one the app already made under this `ref`
  // (idempotent, whatever its state). 400 `invalid-participants` (a MEETING) or
  // `invalid-class-participants` (a CLASS).
  async create(
    viewer: IntegrationViewer,
    input: CreateCallInput,
  ): Promise<IntegrationCallDocument> {
    const scope = recordScope(viewer, input.namespace);
    const mode = input.mode ?? "MEETING";
    const participants = normalParticipants(
      input.participants,
      mode,
      this.ports.classMax,
    );
    if (!participants) {
      throw mode === "CLASS"
        ? invalidClassParticipants()
        : invalidParticipants();
    }
    const existing = await this.calls.findFirst({ ...scope, ref: input.ref });
    if (existing) return existing;
    try {
      return await this.calls.create({
        ...scope,
        ref: input.ref,
        kind: input.kind,
        mode,
        chat: input.chat ?? false,
        state: "OPEN",
        endReason: null,
        participants,
        firstJoinAt: null,
        activeAt: this.ports.now(),
        endedAt: null,
      });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const raced = await this.calls.findFirst({ ...scope, ref: input.ref });
      if (!raced) throw error;
      return raced;
    }
  }

  // The app's own call; any other id is 404 (another app's included). An open
  // call that saw no join for a day reads as ended (EXPIRED) at once.
  async find(
    viewer: IntegrationViewer,
    callId: string,
  ): Promise<IntegrationCallDocument> {
    if (!isObjectIdString(callId)) throw callNotFound();
    const found = await this.calls.findFirst({
      _id: callId,
      appId: viewer.appId,
    });
    if (!found) throw callNotFound();
    return this.expire(found);
  }

  // The app's calls of a namespace, newest first, optionally of one `ref`.
  async list(
    viewer: IntegrationViewer,
    args: {
      namespace: string;
      ref?: string | null;
      first?: number | null;
      after?: string | null;
    },
  ) {
    const scope = recordScope(viewer, args.namespace);
    const filter = args.ref ? { ...scope, ref: args.ref } : scope;
    try {
      const [page, total] = await Promise.all([
        this.calls.paginateByCursor({
          filter,
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: cursorScopeOf("integrationCalls", [
            viewer.appId,
            args.namespace,
            args.ref ?? null,
          ]),
        }),
        this.calls.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // The tokens of a listed participant (what they publish and hear:
  // `joinGrant`). 403 `not-participant`, 410 `call-ended`, 503
  // `calls-unavailable`. The join times are written once the token is minted.
  async join(
    viewer: IntegrationViewer,
    callId: string,
    iss: string,
    sub: string,
  ): Promise<IntegrationCallJoinView> {
    const call = await this.find(viewer, callId);
    if (call.state !== "OPEN") throw callEnded();
    const user = participantKey(iss, sub);
    if (!call.participants.some((p) => p.key === user)) {
      throw notParticipant();
    }
    const { wavix } = this.ports;
    const grant = joinGrant(call, user);
    const room = roomOf(viewer.appId, String(call._id));
    let token: IntegrationCallJoinView["token"];
    let url: string;
    try {
      token = await wavix.minter.mintForTransports({
        sub: user,
        room,
        pubs: grant.pubs,
        subs: grant.subs,
        lim: { maxKbps: INTEGRATION_CALL_MAX_KBPS },
      });
      url = wavix.relayUrl(room);
    } catch (error) {
      if (error instanceof WavixUnavailable) throw callsUnavailable();
      throw error;
    }
    const now = this.ports.now();
    if (!(await this.markJoined(call, user, now))) throw callEnded();
    // The first join of each participant is told, not every reconnection.
    const first = call.participants.find((p) => p.key === user)?.firstJoinAt;
    if (first === null && !this.ports.relayEvents) {
      await this.ports.events.publish(callJoinedEvent(call, { iss, sub }));
    }
    return {
      url,
      room,
      user,
      peerUsers: grant.peerUsers,
      publish: grant.publish,
      screenUser: grant.screenUser,
      token,
      expiresAt: new Date(now.getTime() + wavix.tokenSeconds * 1000),
      live: {
        url: this.ports.access.url(String(call._id)),
        token: this.ports.access.sign({
          app: viewer.appId,
          call: String(call._id),
          key: user,
        }),
        expiresAt: new Date(now.getTime() + this.ports.access.seconds * 1000),
      },
    };
  }

  // Adds people to an open CLASS, all or nothing. 409 `not-class-call`, 410
  // `call-ended`, 400 `invalid-class-participants` (none, over 100, a
  // duplicate, someone already listed, or past the class ceiling).
  async addParticipants(
    viewer: IntegrationViewer,
    callId: string,
    input: CallParticipantInput[],
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const added = addedParticipants(
      call.participants,
      input,
      this.ports.classMax,
    );
    if (!added) throw invalidClassParticipants();
    const room = this.ports.classMax - added.length;
    const updated = await this.calls.raw.updateOne(
      {
        _id: call._id,
        state: "OPEN",
        [`participants.${room}`]: { $exists: false },
        "participants.key": { $nin: added.map((p) => p.key) },
      },
      {
        $push: { participants: { $each: added } },
        $set: { updatedAt: this.ports.now() },
      },
    );
    if (updated.matchedCount === 0) await this.lostRoster(viewer, callId);
    const at = this.ports.now();
    await this.tell(
      call,
      added.map((p) => rosterLive(p, "added", at)),
    );
    return this.find(viewer, callId);
  }

  // Removes people from an open CLASS, all or nothing, never the last HOST.
  // 409 `not-class-call` or `last-host`, 410 `call-ended`, 400
  // `invalid-call-people`. Their raised hands and floor go with them, their
  // open relay sessions are closed (`RelayAdmin`) and their live streams end.
  async removeParticipants(
    viewer: IntegrationViewer,
    callId: string,
    people: { iss: string; sub: string }[],
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const plan = removedKeys(call.participants, people);
    if ("refused" in plan) {
      throw plan.refused === "last-host" ? lastHost() : invalidCallPeople();
    }
    const updated = await this.calls.raw.updateOne(
      {
        _id: call._id,
        state: "OPEN",
        "participants.key": { $all: plan.keys },
        participants: {
          $elemMatch: { role: "HOST", key: { $nin: plan.keys } },
        },
      },
      {
        $pull: {
          participants: { key: { $in: plan.keys } },
          hands: { key: { $in: plan.keys } },
          floor: { key: { $in: plan.keys } },
        },
        $set: { updatedAt: this.ports.now() },
      },
    );
    if (updated.matchedCount === 0) await this.lostRoster(viewer, callId);
    const at = this.ports.now();
    await this.tell(
      call,
      people.map((p) => rosterLive(p, "removed", at)),
    );
    await this.closeSessions(call, plan.keys);
    await this.tellRemoved(call, plan.keys, at);
    return this.find(viewer, callId);
  }

  // `call.left` with reason REMOVED for each person taken off the roster (the
  // relay's own `session.closed` for them is ignored: they are no longer
  // listed), carrying their open session's id when the relay told of one.
  private async tellRemoved(
    call: IntegrationCallDocument,
    keys: string[],
    at: Date,
  ) {
    for (const who of call.participants.filter((p) => keys.includes(p.key))) {
      await this.ports.events.publish(
        callLeftEvent(
          call,
          { iss: who.iss, sub: who.sub },
          {
            sessionId: openSession(who.sessions)?.id ?? null,
            at,
            reason: "REMOVED",
          },
        ),
      );
    }
  }

  // The app's open CLASS call: 404, 410 once over, 409 `not-class-call`.
  private async openClass(viewer: IntegrationViewer, callId: string) {
    const call = await this.find(viewer, callId);
    if (call.state !== "OPEN") throw callEnded();
    if (call.mode !== "CLASS") throw notClassCall();
    return call;
  }

  // Raises or lowers a person's hand in an open CLASS (idempotent). Anyone
  // listed may ask; 403 `not-participant` otherwise, 409 `not-class-call`, 410.
  async setHand(
    viewer: IntegrationViewer,
    callId: string,
    person: Person,
    raised: boolean,
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const key = participantKey(person.iss, person.sub);
    const who = call.participants.find((p) => p.key === key);
    if (!who) throw notParticipant();
    const now = this.ports.now();
    const open = {
      _id: call._id,
      state: "OPEN",
      "participants.key": key,
    } as const;
    const changed = await this.calls.raw.updateOne(
      raised
        ? { ...open, "hands.key": { $ne: key } }
        : { ...open, "hands.key": key },
      raised
        ? {
            $push: {
              hands: { key, iss: who.iss, sub: who.sub, raisedAt: now },
            },
            $set: { updatedAt: now },
          }
        : { $pull: { hands: { key } }, $set: { updatedAt: now } },
    );
    if (changed.modifiedCount > 0) {
      await this.tell(call, [handLive(who, raised, now)]);
    }
    return this.find(viewer, callId);
  }

  // A HOST lets a GUEST publish `media` (6 GUESTs at most; granting again
  // changes the media). The guest's hand goes down; they join again to get the
  // token that publishes. 403 `not-host`, 403 `not-participant` (`to` not
  // listed), 409 `host-has-floor`, 409 `floor-full`, 400 `invalid-floor-media`.
  async grantFloor(
    viewer: IntegrationViewer,
    callId: string,
    by: Person,
    to: Person,
    media: CallMedia[],
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const now = this.ports.now();
    const key = participantKey(to.iss, to.sub);
    const plan = planGrant(
      call,
      participantKey(by.iss, by.sub),
      key,
      media,
      now,
    );
    if ("refused" in plan) throw floorRefusal(plan.refused);
    const { floor } = plan;
    const open = {
      _id: call._id,
      state: "OPEN",
      "participants.key": key,
    } as const;
    const stamp = { $pull: { hands: { key } }, $set: { updatedAt: now } };
    let granted = await this.calls.raw.updateOne(
      { ...open, "floor.key": key },
      { ...stamp, $set: { ...stamp.$set, "floor.$[held].media": floor.media } },
      { arrayFilters: [{ "held.key": key }] },
    );
    if (granted.matchedCount === 0) {
      granted = await this.calls.raw.updateOne(
        {
          ...open,
          "floor.key": { $ne: key },
          $expr: {
            $lt: [{ $size: { $ifNull: ["$floor", []] } }, MAX_FLOOR],
          },
        },
        { ...stamp, $push: { floor } },
      );
    }
    if (granted.matchedCount === 0) {
      const now2 = await this.find(viewer, callId);
      throw now2.state === "OPEN" ? floorFull() : callEnded();
    }
    const lowered = call.hands.some((h) => h.key === key);
    await this.tell(call, [
      ...(lowered ? [handLive(to, false, now)] : []),
      floorLive(to, true, floor.media, now),
    ]);
    const prior = call.floor.find((f) => f.key === key);
    if (prior?.media.some((m) => !floor.media.includes(m))) {
      await this.closeSessions(call, [key]);
    }
    return this.find(viewer, callId);
  }

  // A HOST takes the floor back (idempotent): the guest's publishing session
  // is closed. 403 `not-host`, 403 `not-participant`.
  async revokeFloor(
    viewer: IntegrationViewer,
    callId: string,
    by: Person,
    from: Person,
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const key = participantKey(from.iss, from.sub);
    this.requireHost(call, by);
    const held = call.floor.find((f) => f.key === key);
    if (!call.participants.some((p) => p.key === key)) throw notParticipant();
    if (!held) return call;
    const now = this.ports.now();
    await this.calls.raw.updateOne(
      { _id: call._id, state: "OPEN" },
      { $pull: { floor: { key } }, $set: { updatedAt: now } },
    );
    await this.tell(call, [floorLive(from, false, held.media, now)]);
    await this.closeSessions(call, [key]);
    return this.find(viewer, callId);
  }

  // A HOST mutes `media` of a person: the clients are told (`mute`), and a
  // guest holding the floor loses those media (the floor with the last one) and
  // their session is closed. 403 `not-host`, 403 `not-participant`, 400
  // `invalid-floor-media`.
  async muteParticipant(
    viewer: IntegrationViewer,
    callId: string,
    by: Person,
    person: Person,
    media: CallMedia[],
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    this.requireHost(call, by);
    const key = participantKey(person.iss, person.sub);
    if (!call.participants.some((p) => p.key === key)) throw notParticipant();
    const muted = floorMedia(media);
    if (!muted) throw invalidFloorMedia();
    const now = this.ports.now();
    const held = call.floor.find((f) => f.key === key);
    if (held) {
      const left = mutedMedia(held.media, muted);
      await this.calls.raw.updateOne(
        { _id: call._id, state: "OPEN", "floor.key": key },
        left
          ? { $set: { "floor.$.media": left, updatedAt: now } }
          : { $pull: { floor: { key } }, $set: { updatedAt: now } },
      );
      await this.closeSessions(call, [key]);
    }
    await this.tell(call, [muteLive(person, muted, now)]);
    return this.find(viewer, callId);
  }

  // 403 `not-host` unless `by` is a HOST of the call.
  private requireHost(call: IntegrationCallDocument, by: Person) {
    if (!isHost(call, participantKey(by.iss, by.sub))) throw notHost();
  }

  // Tells the open live streams of the call.
  private tell(
    call: IntegrationCallDocument,
    events: Parameters<typeof tellLive>[2],
  ) {
    return tellLive(this.ports.live, String(call._id), events, this.ports.warn);
  }

  // Ends these participants' relay sessions; a refusal of the relay is
  // logged, never thrown (their token lapses on its own).
  private async closeSessions(call: IntegrationCallDocument, keys: string[]) {
    const room = roomOf(call.appId, String(call._id));
    const results = await Promise.allSettled(
      keys.map((participant) =>
        this.ports.relay.closeParticipant({ room, participant }),
      ),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        this.ports.warn("relay: a participant's sessions were not closed");
      }
    }
  }

  // A roster change matched nothing: the call ended, or another change got
  // there first and the roster no longer fits it.
  private async lostRoster(viewer: IntegrationViewer, callId: string) {
    const now = await this.find(viewer, callId);
    if (now.state !== "OPEN") throw callEnded();
    throw invalidCallPeople();
  }

  // Ends an open call (an ended one is answered as it is). Later joins are 410.
  async end(
    viewer: IntegrationViewer,
    callId: string,
  ): Promise<IntegrationCallDocument> {
    const call = await this.find(viewer, callId);
    if (call.state !== "OPEN") return call;
    const ended = await this.calls.raw.updateOne(
      { _id: call._id, state: "OPEN" },
      {
        $set: {
          state: "ENDED",
          endReason: "REQUESTED",
          endedAt: this.ports.now(),
          updatedAt: this.ports.now(),
        },
      },
    );
    if (ended.modifiedCount > 0) {
      await this.ports.events.publish(callEndedEvent(call, "REQUESTED"));
      await this.tell(call, [endedLive("REQUESTED", this.ports.now())]);
    }
    return this.find(viewer, callId);
  }

  // Writes a join: the participant's first and last time, the call's first
  // time and its activity. False when the call ended meanwhile.
  private async markJoined(
    call: IntegrationCallDocument,
    key: string,
    now: Date,
  ) {
    const open = { _id: call._id, state: "OPEN" } as const;
    const marked = await this.calls.raw.updateOne(
      open,
      {
        $set: {
          "participants.$[who].lastJoinAt": now,
          activeAt: now,
          updatedAt: now,
        },
      },
      { arrayFilters: [{ "who.key": key }] },
    );
    if (marked.matchedCount === 0) return false;
    await this.calls.raw.updateOne(
      { ...open, participants: { $elemMatch: { key, firstJoinAt: null } } },
      { $set: { "participants.$.firstJoinAt": now } },
    );
    await this.calls.raw.updateOne(
      { ...open, firstJoinAt: null },
      { $set: { firstJoinAt: now } },
    );
    return true;
  }

  // An open call that saw no join for a day is ENDED (EXPIRED) now, lazily, on
  // any read; the sweep does the same for the calls nobody reads.
  private async expire(
    call: IntegrationCallDocument,
  ): Promise<IntegrationCallDocument> {
    if (call.state !== "OPEN") return call;
    if (!expired(call.activeAt, this.ports.now())) return call;
    const ended = await this.calls.raw.updateOne(
      { _id: call._id, state: "OPEN", activeAt: call.activeAt },
      {
        $set: {
          state: "ENDED",
          endReason: "EXPIRED",
          endedAt: this.ports.now(),
          updatedAt: this.ports.now(),
        },
      },
    );
    if (ended.modifiedCount > 0) {
      await this.ports.events.publish(callEndedEvent(call, "EXPIRED"));
      await this.tell(call, [endedLive("EXPIRED", this.ports.now())]);
    }
    return (await this.calls.findById(String(call._id))) ?? call;
  }
}

export type { IntegrationCallParticipant };
