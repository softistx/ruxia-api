import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { CallStartLimit } from "../../limits/ports";
import type { ModelsService } from "../models";
import type { PersonaDocument } from "../personas";
import type { DirectEvents } from "../social/direct.events";
import type { GroupsService } from "../social/services/groups.service";
import { familyOf } from "../voice/voice.rules";
import type { AssistantAgent } from "./calls.assistant.agent";
import { wakeNameOf, wakeNamesOf } from "./calls.assistant.rules";
import {
  assistantOf,
  assistantUnset,
  personaIds,
} from "./calls.assistant.utils";
import {
  assistantNotAllowed,
  assistantNotManager,
  assistantTaken,
  callEnded,
  callNotActive,
  callRemoved,
  limitedAssistant,
  notInCall,
} from "./calls.errors";
import type { CallDocument } from "./calls.model";
import type { CallRoomDocument } from "./calls.rooms.model";
import type { CallRoomsService } from "./calls.rooms.service";
import { publishRoom } from "./calls.rooms.utils";
import { roomOf } from "./calls.rules";
import type { CallsService } from "./calls.service";
import { publishCall } from "./calls.utils";

export type CallAssistantPorts = {
  mongo: Pick<AppMongo, "db">;
  events: DirectEvents;
  agent: AssistantAgent;
  // Counts an invitation against the member's limit (throws `Throttled`).
  limit: (viewerId: string) => CallStartLimit;
  now: () => Date;
  calls: Pick<CallsService, "find">;
  rooms: Pick<CallRoomsService, "find" | "canModerate">;
  groups: Pick<GroupsService, "load">;
  models: Pick<ModelsService, "requireAvailable">;
  withinBudget: (memberId: string, provider: string) => Promise<boolean>;
};

export type CallAssistantSource = "CONVERSATION" | "MINE";

export type CallAssistantCandidate = {
  personaId: string;
  name: string;
  avatarKey: string | null;
  source: CallAssistantSource;
  wakeName: string | null;
};

export type CallAssistantView = {
  personaId: string;
  name: string;
  avatarKey: string | null;
  invitedBy: string;
  since: Date;
  voice: boolean;
  writes: boolean;
  wakeName: string | null;
  outOfBudget: boolean;
  mayManage: boolean;
};

// What the two kinds of call differ by, for one of them.
type Target = {
  relayRoom: string;
  // Who may dismiss: anyone who reaches a 1:1, else the inviter or a moderator.
  anyDismisses: boolean;
  moderates(): Promise<boolean>;
  // Throws unless the call is on with the viewer in it.
  requirePresent(): void;
  // The conversation the personas of which may be invited; none in a 1:1.
  conversationId: string | null;
  current: {
    personaId: string | null;
    by: string | null;
    sessionId: string | null;
  };
  // Writes while the call is on (and, with `present`, the viewer in it) and
  // `where` still holds; false when it did not.
  write(
    where: Record<string, unknown>,
    update: Record<string, unknown>,
    present?: boolean,
  ): Promise<boolean>;
  announce(by: string): Promise<unknown>;
};

type Doc = CallDocument | CallRoomDocument;

// Invites one assistant at a time into a call or group call, and dismisses it.
export class CallAssistantService {
  constructor(
    private readonly ports: CallAssistantPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("calls: needs a viewer");
    return this.viewer.id;
  }

  async candidates(callId: string): Promise<CallAssistantCandidate[]> {
    const target = this.callTarget(await this.ports.calls.find(callId));
    target.requirePresent();
    return this.candidatesOf(target);
  }

  async roomCandidates(roomId: string): Promise<CallAssistantCandidate[]> {
    const target = this.roomTarget(await this.ports.rooms.find(roomId));
    target.requirePresent();
    return this.candidatesOf(target);
  }

  async invite(callId: string, personaId: string, replace: boolean) {
    const call = await this.ports.calls.find(callId);
    await this.claim(this.callTarget(call), personaId, replace);
    return this.ports.calls.find(callId);
  }

  async inviteRoom(roomId: string, personaId: string, replace: boolean) {
    const room = await this.ports.rooms.find(roomId);
    await this.claim(this.roomTarget(room), personaId, replace);
    return this.ports.rooms.find(roomId);
  }

  async dismiss(callId: string) {
    const call = await this.ports.calls.find(callId);
    await this.release(this.callTarget(call));
    return this.ports.calls.find(callId);
  }

  async dismissRoom(roomId: string) {
    const room = await this.ports.rooms.find(roomId);
    await this.release(this.roomTarget(room));
    return this.ports.rooms.find(roomId);
  }

  async setWriting(callId: string, on: boolean) {
    const call = await this.ports.calls.find(callId);
    await this.writing(this.callTarget(call), on);
    return this.ports.calls.find(callId);
  }

  async setRoomWriting(roomId: string, on: boolean) {
    const room = await this.ports.rooms.find(roomId);
    await this.writing(this.roomTarget(room), on);
    return this.ports.rooms.find(roomId);
  }

  // The assistant of a call the viewer reached; null without one.
  async ofCall(call: CallDocument) {
    return this.view(call, async () => true);
  }

  async ofRoom(room: CallRoomDocument) {
    return this.view(
      room,
      async () =>
        room.assistantBy === this.me ||
        (await this.ports.rooms.canModerate(room)),
    );
  }

  private async view(
    doc: Doc,
    mayManage: () => Promise<boolean>,
  ): Promise<CallAssistantView | null> {
    const { assistantPersonaId: id, assistantBy: by } = doc;
    if (!id || !by || !doc.assistantSince) return null;
    const persona = await this.persona(id);
    if (!persona) return null;
    return {
      personaId: id,
      name: persona.name,
      avatarKey: persona.avatarKey ?? null,
      invitedBy: by,
      since: doc.assistantSince,
      voice: doc.assistantVoice ?? false,
      writes: doc.assistantWrites ?? true,
      wakeName: wakeNameOf(persona),
      outOfBudget: await this.outOfBudget(by, persona.defaultModelId),
      mayManage: await mayManage(),
    };
  }

  // Whether the inviter, who pays, is out of budget for the persona's model.
  private async outOfBudget(memberId: string, modelId: string) {
    const model = await this.ports.models
      .requireAvailable(modelId)
      .catch(() => null);
    if (!model) return false;
    return !(await this.ports.withinBudget(memberId, model.provider));
  }

  private async persona(id: string) {
    const [oid] = personaIds([id]);
    return oid ? this.ports.mongo.db.personas.findById(oid) : undefined;
  }

  private async candidatesOf(target: Target) {
    const { personas } = this.ports.mongo.db;
    const group = target.conversationId
      ? await this.ports.groups.load(target.conversationId)
      : undefined;
    const invited = group
      ? await personas.findMany({
          filter: {
            _id: { $in: personaIds(group.personas.map((p) => p.personaId)) },
            type: "assistant",
          },
        })
      : [];
    const mine = await personas.findMany({
      filter: { ownerId: this.me, type: "assistant" },
      sort: { name: 1, _id: 1 },
    });
    const listed = new Set(invited.map((p) => String(p._id)));
    const candidate = (
      source: CallAssistantSource,
      persona: PersonaDocument,
    ) => ({
      personaId: String(persona._id),
      name: persona.name,
      avatarKey: persona.avatarKey ?? null,
      source,
      wakeName: wakeNameOf(persona),
    });
    const allowed = (p: PersonaDocument) =>
      !p.mature || group?.adultsOnly === true;
    return [
      ...invited.filter(allowed).map((p) => candidate("CONVERSATION", p)),
      ...mine
        .filter((p) => !listed.has(String(p._id)) && allowed(p))
        .map((p) => candidate("MINE", p)),
    ];
  }

  private async manages(target: Target) {
    return target.current.by === this.me || (await target.moderates());
  }

  private async claim(target: Target, personaId: string, replace: boolean) {
    target.requirePresent();
    const candidates = await this.candidatesOf(target);
    const chosen = candidates.find((c) => c.personaId === personaId);
    if (!chosen?.wakeName) throw assistantNotAllowed();
    const { current } = target;
    if (current.personaId === personaId && current.by === this.me) return;
    await limitedAssistant(this.ports.limit(this.me));
    if (current.personaId && !(replace && (await this.manages(target)))) {
      // A deleted persona no longer holds the place.
      if (await this.persona(current.personaId)) throw assistantTaken();
    }
    const since = this.ports.now();
    const claimed = await target.write(
      { assistantPersonaId: current.personaId },
      {
        $set: {
          assistantPersonaId: personaId,
          assistantBy: this.me,
          assistantSince: since,
          assistantSessionId: null,
          assistantVoice: false,
          assistantWrites: true,
          assistantTurns: 0,
          updatedAt: since,
        },
      },
      true,
    );
    if (!claimed) throw assistantTaken();
    await this.stopAgent(current.sessionId);
    await this.startAgent(target, chosen.personaId, since);
    await target.announce(this.me);
  }

  // Gives the assistant a voice; without one it stays invited in writing.
  private async startAgent(target: Target, personaId: string, since: Date) {
    const persona = await this.persona(personaId);
    if (!persona) return;
    const sessionId = await this.ports.agent
      .start({
        relayRoom: target.relayRoom,
        personaId,
        invitedBy: this.me,
        names: wakeNamesOf(persona),
        language: familyOf(this.viewer?.locale ?? "") === "en" ? "en" : "fr",
      })
      .catch(() => null);
    if (!sessionId) return;
    const kept = await target.write(
      {
        assistantPersonaId: personaId,
        assistantBy: this.me,
        assistantSince: since,
      },
      { $set: { assistantSessionId: sessionId, assistantVoice: true } },
    );
    if (!kept) await this.stopAgent(sessionId);
  }

  // Best effort: the session also ends with the relay room.
  private async stopAgent(sessionId: string | null) {
    if (sessionId) await this.ports.agent.stop(sessionId).catch(() => {});
  }

  private async release(target: Target) {
    const { personaId, sessionId } = target.current;
    if (!personaId) return;
    if (!(target.anyDismisses || (await this.manages(target)))) {
      throw assistantNotManager();
    }
    const released = await target.write(
      { assistantPersonaId: personaId },
      { $unset: assistantUnset, $set: { updatedAt: this.ports.now() } },
    );
    if (!released) return;
    await this.stopAgent(sessionId);
    await target.announce(this.me);
  }

  private async writing(target: Target, on: boolean) {
    const { personaId } = target.current;
    if (!personaId) return;
    if (!(await this.manages(target))) throw assistantNotManager();
    const done = await target.write(
      { assistantPersonaId: personaId },
      { $set: { assistantWrites: on, updatedAt: this.ports.now() } },
    );
    if (done) await target.announce(this.me);
  }

  private callTarget(call: CallDocument): Target {
    return {
      relayRoom: roomOf(String(call._id)),
      anyDismisses: true,
      moderates: async () => false,
      requirePresent: () => {
        if (call.state === "RINGING") throw callNotActive();
        if (call.state !== "ACTIVE") throw callEnded();
      },
      conversationId: null,
      current: assistantOf(call),
      write: async (where, update) => {
        const done = await this.ports.mongo.db.calls.raw.updateOne(
          { _id: call._id, state: "ACTIVE", ...where },
          update,
        );
        return done.matchedCount > 0;
      },
      announce: (by) => publishCall(this.ports, call, "assistant", by),
    };
  }

  private roomTarget(room: CallRoomDocument): Target {
    return {
      relayRoom: `r-${String(room._id)}`,
      anyDismisses: false,
      moderates: () => this.ports.rooms.canModerate(room),
      requirePresent: () => {
        if (room.state === "ENDED") throw callEnded();
        if (room.removedIds.includes(this.me)) throw callRemoved();
        if (!room.present.includes(this.me)) throw notInCall();
      },
      conversationId: room.conversationId,
      current: assistantOf(room),
      write: async (where, update, present) => {
        const done = await this.ports.mongo.db.callRooms.raw.updateOne(
          {
            _id: room._id,
            state: "OPEN",
            ...(present ? { present: this.me } : {}),
            ...where,
          },
          update,
        );
        return done.matchedCount > 0;
      },
      announce: (by) => publishRoom(this.ports, room, "assistant", by),
    };
  }
}
