import { isObjectIdString } from "@softistx/mongo";
import type { RelayEvent } from "@softistx/wavix-server";
import type { AppMongo } from "../../config/db";
import type { CallLiveEvents } from "./integration.calls.live";
import { presenceLive, tellLive } from "./integration.calls.live.events";
import type { IntegrationCallDocument } from "./integration.calls.model";
import { parseRoom } from "./integration.calls.presence.rules";
import { callJoinedEvent, callLeftEvent } from "./integration.webhook.events";
import type { WebhookEvents } from "./integration.webhook.publisher";

type Ports = {
  mongo: Pick<AppMongo, "db">;
  events: WebhookEvents;
  live: CallLiveEvents;
  warn: (message: string) => void;
};

// What `record` did with an event: `recorded` (new, told), `duplicate` (the
// session was already known that way: nothing changes), `ignored` (not an
// integration room, a call or a person we do not list).
export type PresenceOutcome = "recorded" | "duplicate" | "ignored";

const SESSIONS_KEPT = 200;

type CallId = IntegrationCallDocument["_id"];

// The relay's session events (`session.opened`, `session.closed`) stored on
// the call's participants. Events are at-least-once and unordered, so a
// session is keyed by its id and each step is one conditional write: an event
// seen again changes nothing, and a close that arrives first is kept (its
// `openedAt` is filled when the open arrives). Each new fact is told once, as
// the `call.joined` / `call.left` webhooks and a `presence` live event.
export class IntegrationCallsPresence {
  constructor(private readonly ports: Ports) {}

  async record(event: RelayEvent): Promise<PresenceOutcome> {
    const room = parseRoom(event.room);
    if (!room || !isObjectIdString(room.callId)) return "ignored";
    const { db } = this.ports.mongo;
    const call = await db.integrationCalls.findFirst({
      _id: room.callId,
      appId: room.appId,
    });
    const who = call?.participants.find((p) => p.key === event.participant);
    if (!call || !who) return "ignored";
    const at = new Date(event.at);
    const sid = event.sessionId;
    const fresh =
      event.type === "session.opened"
        ? await this.opened(call._id, who.key, sid, at)
        : await this.closed(call._id, who.key, sid, at, event.reason);
    if (!fresh) return "duplicate";
    const person = { iss: who.iss, sub: who.sub };
    if (event.type === "session.opened") {
      await this.ports.events.publish(
        callJoinedEvent(call, person, { sessionId: sid, at }),
      );
      await tellLive(
        this.ports.live,
        String(call._id),
        [presenceLive(person, true, null, at)],
        this.ports.warn,
      );
    } else {
      await this.ports.events.publish(
        callLeftEvent(call, person, {
          sessionId: sid,
          at,
          reason: event.reason,
        }),
      );
      await tellLive(
        this.ports.live,
        String(call._id),
        [presenceLive(person, false, event.reason, at)],
        this.ports.warn,
      );
    }
    return "recorded";
  }

  private get raw() {
    return this.ports.mongo.db.integrationCalls.raw;
  }

  // Adds the session when unknown, else fills the opening time of a session
  // that was first seen closed. True when either changed something.
  private async opened(callId: CallId, key: string, sid: string, at: Date) {
    const added = await this.raw.updateOne(
      this.has(callId, key, { "sessions.id": { $ne: sid } }),
      {
        $push: {
          "participants.$[p].sessions": {
            $each: [{ id: sid, openedAt: at, closedAt: null, reason: null }],
            $slice: -SESSIONS_KEPT,
          },
        },
      },
      { arrayFilters: [{ "p.key": key }] },
    );
    if (added.modifiedCount > 0) return true;
    const filled = await this.raw.updateOne(
      this.has(callId, key, {
        sessions: { $elemMatch: { id: sid, openedAt: null } },
      }),
      { $set: { "participants.$[p].sessions.$[s].openedAt": at } },
      { arrayFilters: [{ "p.key": key }, { "s.id": sid, "s.openedAt": null }] },
    );
    return filled.modifiedCount > 0;
  }

  // Closes the session when open, else records one first seen closed. True
  // when either changed something (a second close changes nothing).
  private async closed(
    callId: CallId,
    key: string,
    sid: string,
    at: Date,
    reason: string,
  ) {
    const closed = await this.raw.updateOne(
      this.has(callId, key, {
        sessions: { $elemMatch: { id: sid, closedAt: null } },
      }),
      {
        $set: {
          "participants.$[p].sessions.$[s].closedAt": at,
          "participants.$[p].sessions.$[s].reason": reason,
        },
      },
      { arrayFilters: [{ "p.key": key }, { "s.id": sid, "s.closedAt": null }] },
    );
    if (closed.modifiedCount > 0) return true;
    const added = await this.raw.updateOne(
      this.has(callId, key, { "sessions.id": { $ne: sid } }),
      {
        $push: {
          "participants.$[p].sessions": {
            $each: [{ id: sid, openedAt: null, closedAt: at, reason }],
            $slice: -SESSIONS_KEPT,
          },
        },
      },
      { arrayFilters: [{ "p.key": key }] },
    );
    return added.modifiedCount > 0;
  }

  // The call, with a participant of that key matching `match`.
  private has(callId: CallId, key: string, match: Record<string, unknown>) {
    return {
      _id: callId,
      participants: { $elemMatch: { key, ...match } },
    };
  }
}
