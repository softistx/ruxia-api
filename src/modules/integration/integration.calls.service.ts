import {
  ConflictError,
  InvalidCursorError,
  isObjectIdString,
} from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import type { CallKind } from "../calls/calls.model";
import { type WavixPorts, WavixUnavailable } from "../voice/voice.wavix";
import type {
  IntegrationCallDocument,
  IntegrationCallMode,
  IntegrationCallParticipant,
  IntegrationCallRole,
} from "./integration.calls.model";
import {
  addedParticipants,
  type CallMedia,
  expired,
  INTEGRATION_CALL_MAX_KBPS,
  joinGrant,
  MAX_CLASS_PARTICIPANTS,
  normalParticipants,
  participantKey,
  removedKeys,
  roomOf,
} from "./integration.calls.rules";
import {
  callEnded,
  callNotFound,
  callsUnavailable,
  invalidCallPeople,
  invalidClassParticipants,
  invalidCursor,
  invalidParticipants,
  lastHost,
  notClassCall,
  notParticipant,
} from "./integration.errors";
import type { IntegrationViewer } from "./integration.service";
import { recordScope } from "./integration.utils";
import { callEndedEvent, callJoinedEvent } from "./integration.webhook.events";
import type { WebhookEvents } from "./integration.webhook.publisher";

export type CreateCallInput = {
  namespace: string;
  ref: string;
  kind: CallKind;
  // MEETING when left out.
  mode?: IntegrationCallMode | null;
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
};

type Ports = {
  mongo: Pick<AppMongo, "db">;
  wavix: WavixPorts;
  // Tells the consumer (`call.joined`, `call.ended`), after the change.
  events: WebhookEvents;
  now: () => Date;
};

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
    const participants = normalParticipants(input.participants, mode);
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
    if (first === null) {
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
    };
  }

  // Adds people to an open CLASS, all or nothing. 409 `not-class-call`, 410
  // `call-ended`, 400 `invalid-class-participants` (none, over 100, a
  // duplicate, someone already listed, or past 250 people).
  async addParticipants(
    viewer: IntegrationViewer,
    callId: string,
    input: CallParticipantInput[],
  ): Promise<IntegrationCallDocument> {
    const call = await this.openClass(viewer, callId);
    const added = addedParticipants(call.participants, input);
    if (!added) throw invalidClassParticipants();
    const room = MAX_CLASS_PARTICIPANTS - added.length;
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
    return this.find(viewer, callId);
  }

  // Removes people from an open CLASS, all or nothing, never the last HOST.
  // 409 `not-class-call` or `last-host`, 410 `call-ended`, 400
  // `invalid-call-people`. Temporary, until the relay can close a participant's sessions: close the removed people's open
  // relay sessions; until then a removed person's token lapses on its own.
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
        $pull: { participants: { key: { $in: plan.keys } } },
        $set: { updatedAt: this.ports.now() },
      },
    );
    if (updated.matchedCount === 0) await this.lostRoster(viewer, callId);
    return this.find(viewer, callId);
  }

  // The app's open CLASS call: 404, 410 once over, 409 `not-class-call`.
  private async openClass(viewer: IntegrationViewer, callId: string) {
    const call = await this.find(viewer, callId);
    if (call.state !== "OPEN") throw callEnded();
    if (call.mode !== "CLASS") throw notClassCall();
    return call;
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
    }
    return (await this.calls.findById(String(call._id))) ?? call;
  }
}

export type { IntegrationCallParticipant };
