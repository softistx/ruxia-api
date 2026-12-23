import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import { invalidInput } from "../../shared/errors";
import {
  type ModelAdapters,
  notFound,
  type SpendRecorder,
} from "../conversations";
import { isUnfiltered, type ModelsService } from "../models";
import { type PersonaDocument, promptOf } from "../personas";
import type { GroupsService } from "../social/services/groups.service";
import { pairKey } from "../social/social.rules";
import { brainEvents } from "../voice/voice.brain.rules";
import {
  ASSISTANT_ANSWER_TIMEOUT_MS,
  ASSISTANT_ANSWER_TOKENS,
  ASSISTANT_FOLLOW_UP_WINDOW_MS,
  ASSISTANT_TURN_HISTORY,
  ASSISTANT_TURN_TTL_MS,
  assistantTurnRequest,
  thoughtFilter,
  turnMessages,
  VOICE_CALL_INSTRUCTIONS,
} from "./calls.assistant.brain.rules";
import {
  ASSISTANT_TURNS_MAX,
  addressedTo,
  wakeNamesOf,
} from "./calls.assistant.rules";
import { personaIds } from "./calls.assistant.utils";
import { speakerIdOf, transcriptRoomOf } from "./calls.transcripts.rules";

type Model = Awaited<ReturnType<ModelsService["requireAvailable"]>>;
type Usage = Parameters<SpendRecorder["record"]>[2];

// A spoken answer to write in the call's conversation: the group or channel of
// a room, the 1:1 of its two members for a call.
export type WrittenAnswer = {
  callType: "CALL" | "ROOM";
  conversationId: string;
  personaId: string;
  personaName: string;
  text: string;
};

// What the member who invited the assistant gives it: their models, budget and
// way of writing in a conversation.
export interface Inviter {
  models: Pick<ModelsService, "requireAvailable" | "firstFiltered">;
  withinBudget(provider: string): Promise<boolean>;
  spend(model: Model, usage: Usage): Promise<unknown>;
  group: GroupsService["load"];
  post(answer: WrittenAnswer): Promise<void>;
  names(memberIds: string[]): Promise<{ id: string; name: string }[]>;
}

export interface AssistantBrainPorts {
  mongo: Pick<AppMongo, "db">;
  seal: (context: string, text: string) => string;
  unseal: (context: string, sealed: string) => string | null;
  adapters: Pick<ModelAdapters, "adapterFor">;
  inviter: (memberId: string) => Inviter;
  optedOut: (memberIds: string[]) => Promise<Set<string>>;
  now: () => Date;
  warn: (message: string) => void;
}

// The call or group call a turn belongs to, as the brain reads it.
type Call = {
  callType: "CALL" | "ROOM";
  id: string;
  conversationId: string;
  members: string[];
  personaId: string;
  inviterId: string;
  sessionId: string;
  writes: boolean;
};

export type AssistantTurn = {
  call: Call;
  persona: PersonaDocument;
  model: Model;
  unfiltered: boolean;
  speakerId: string;
  said: string;
  heard: { speakerId: string; text: string }[];
  turn: number;
};

// The assistant of a call: a sentence that names it is answered by the persona,
// at the inviter's expense. A turn it may not answer is met with silence.
export class CallAssistantBrain {
  constructor(private readonly ports: AssistantBrainPorts) {}

  // Null is a silent turn. A body that is not one is
  // `validation.errors.invalid-input`; a session the call does not hold is
  // `conversations.errors.not-found`.
  async begin(body: unknown): Promise<{ turn: AssistantTurn | null }> {
    const parsed = assistantTurnRequest.safeParse(body);
    if (!parsed.success || parsed.data.text.trim() === "") {
      throw invalidInput([{ path: "text", code: "validation.errors.invalid" }]);
    }
    const request = parsed.data;
    const call = await this.callOf(request.room, request.session);
    const silent = { turn: null };
    const speakerId = speakerIdOf(request.speaker);
    if (!speakerId || !call.members.includes(speakerId)) return silent;
    const context = (request.context ?? []).flatMap((line) => {
      const id = speakerIdOf(line.speaker);
      return id && call.members.includes(id)
        ? [{ speakerId: id, text: line.text }]
        : [];
    });
    const optedOut = await this.ports.optedOut([
      speakerId,
      ...context.map((line) => line.speakerId),
    ]);
    if (optedOut.has(speakerId)) return silent;
    const persona = await this.persona(call.personaId);
    if (!persona) return silent;
    const addressed =
      request.addressed !== undefined ||
      addressedTo(request.text, wakeNamesOf(persona)) ||
      (await this.followsUp(call, speakerId));
    if (!addressed) return silent;
    const answerable = await this.modelOf(call, persona);
    if (!answerable) return silent;
    if (!(await this.takeTurn(call))) return silent;
    return {
      turn: {
        call,
        persona,
        ...answerable,
        speakerId,
        said: request.text,
        heard: context.filter((line) => !optedOut.has(line.speakerId)),
        turn: request.turn,
      },
    };
  }

  // The answer's events. The agent leaving (someone talked over the reply)
  // stops the model and keeps what it said.
  async *stream(turn: AssistantTurn | null, signal: AbortSignal) {
    if (!turn) {
      yield brainEvents.event("done", {});
      return;
    }
    const filter = thoughtFilter();
    let text = "";
    let usage: Usage | undefined;
    let failed = false;
    try {
      const events = this.ports.adapters
        .adapterFor(turn.model)
        .stream(
          await this.promptFor(turn),
          AbortSignal.any([
            signal,
            AbortSignal.timeout(ASSISTANT_ANSWER_TIMEOUT_MS),
          ]),
        );
      for await (const event of events) {
        if (event.type === "usage") usage = event.usage;
        if (event.type !== "text-delta") continue;
        const said = filter.push(event.text);
        if (said === "") continue;
        text += said;
        yield brainEvents.event("delta", { text: said });
      }
      const rest = filter.end();
      if (rest !== "") {
        text += rest;
        yield brainEvents.event("delta", { text: rest });
      }
    } catch (error) {
      if (!signal.aborted) {
        failed = true;
        this.ports.warn(
          `call assistant answer failed: ${error instanceof Error ? error.name : "error"}`,
        );
      }
    } finally {
      await this.keep(turn, text.trim(), usage);
    }
    yield failed
      ? brainEvents.event("error", { code: "voice.errors.unavailable" })
      : brainEvents.event("done", {});
  }

  // The call of a relay room, while it holds the session the agent names.
  private async callOf(room: string, session: string): Promise<Call> {
    const found = transcriptRoomOf(room);
    if (!found) throw notFound();
    const _id = new ObjectId(found.id);
    const { db } = this.ports.mongo;
    const where = { assistantSessionId: session };
    const doc =
      found.callType === "CALL"
        ? await db.calls.findFirst({ _id, state: "ACTIVE", ...where })
        : await db.callRooms.findFirst({ _id, state: "OPEN", ...where });
    if (!doc?.assistantPersonaId || !doc.assistantBy) throw notFound();
    return {
      callType: found.callType,
      id: found.id,
      conversationId:
        "conversationId" in doc
          ? doc.conversationId
          : pairKey(doc.callerId, doc.calleeId),
      members: "present" in doc ? doc.present : [doc.callerId, doc.calleeId],
      personaId: doc.assistantPersonaId,
      inviterId: doc.assistantBy,
      sessionId: session,
      writes: doc.assistantWrites,
    };
  }

  private async persona(id: string) {
    const [oid] = personaIds([id]);
    return oid ? this.ports.mongo.db.personas.findById(oid) : undefined;
  }

  // The agent keeps listening to a speaker it has just answered.
  private async followsUp(call: Call, speakerId: string) {
    const since = this.ports.now().getTime() - ASSISTANT_FOLLOW_UP_WINDOW_MS;
    const last = await this.ports.mongo.db.callAssistantTurns.findFirst({
      callId: call.id,
      speakerId,
      sessionId: call.sessionId,
      createdAt: { $gte: new Date(since) },
    });
    return Boolean(last);
  }

  // The persona's model, or a filtered one outside an 18+ group; null when
  // there is none or the inviter is out of budget for it. A mature persona
  // only answers in an 18+ group.
  private async modelOf(call: Call, persona: PersonaDocument) {
    const inviter = this.ports.inviter(call.inviterId);
    const group =
      call.callType === "ROOM"
        ? await inviter.group(call.conversationId)
        : undefined;
    const adults = group?.adultsOnly === true;
    if (persona.mature && !adults) return null;
    try {
      let model: Model | null = await inviter.models.requireAvailable(
        persona.defaultModelId,
      );
      if (!adults && isUnfiltered(model)) {
        model = await inviter.models.firstFiltered();
      }
      if (!model || !(await inviter.withinBudget(model.provider))) return null;
      return { model, unfiltered: adults && isUnfiltered(model) };
    } catch {
      this.ports.warn("call assistant answer: its model is not available");
      return null;
    }
  }

  // Counts the turn against the invitation's cap.
  private async takeTurn(call: Call) {
    const { db } = this.ports.mongo;
    const collection = call.callType === "CALL" ? db.calls : db.callRooms;
    const done = await collection.raw.updateOne(
      {
        _id: new ObjectId(call.id),
        assistantSessionId: call.sessionId,
        assistantTurns: { $lt: ASSISTANT_TURNS_MAX },
      },
      { $inc: { assistantTurns: 1 } },
    );
    return done.matchedCount > 0;
  }

  private async promptFor(turn: AssistantTurn) {
    const past = (
      await this.ports.mongo.db.callAssistantTurns.findMany({
        filter: { callId: turn.call.id, personaId: turn.call.personaId },
        sort: { _id: -1 },
        limit: ASSISTANT_TURN_HISTORY,
      })
    ).reverse();
    const names = new Map(
      (
        await this.ports
          .inviter(turn.call.inviterId)
          .names([
            turn.speakerId,
            ...turn.heard.map((line) => line.speakerId),
            ...past.map((t) => t.speakerId),
          ])
      ).map((n) => [n.id, n.name]),
    );
    const name = (id: string) => names.get(id) ?? "Someone";
    const open = (context: string, sealed: string) =>
      this.ports.unseal(context, sealed) ?? "";
    const system = [
      promptOf(turn.persona, "the call", null, turn.unfiltered),
      VOICE_CALL_INSTRUCTIONS,
    ].join("\n\n");
    return {
      system: [{ text: system }],
      messages: turnMessages(
        past.map((t) => ({
          name: name(t.speakerId),
          text: open(`${t._id}:said`, t.said),
          answer: open(`${t._id}:answer`, t.answer),
        })),
        turn.heard.map((line) => ({
          name: name(line.speakerId),
          text: line.text,
        })),
        { name: name(turn.speakerId), text: turn.said },
      ),
      maxTokens: ASSISTANT_ANSWER_TOKENS,
    };
  }

  // Charges the inviter, keeps the turn and, with writing on, posts the answer in the conversation. It never fails the answer.
  private async keep(
    turn: AssistantTurn,
    answer: string,
    usage: Usage | undefined,
  ) {
    const { call } = turn;
    const inviter = this.ports.inviter(call.inviterId);
    try {
      if (usage) await inviter.spend(turn.model, usage);
      const _id = new ObjectId();
      const now = this.ports.now();
      await this.ports.mongo.db.callAssistantTurns.create({
        _id,
        callId: call.id,
        callType: call.callType,
        speakerId: turn.speakerId,
        inviterId: call.inviterId,
        personaId: call.personaId,
        sessionId: call.sessionId,
        turn: turn.turn,
        said: this.ports.seal(`${_id}:said`, turn.said),
        answer: this.ports.seal(`${_id}:answer`, answer),
        expiresAt: new Date(now.getTime() + ASSISTANT_TURN_TTL_MS),
      });
      if (call.writes && answer !== "") {
        await inviter.post({
          callType: call.callType,
          conversationId: call.conversationId,
          personaId: call.personaId,
          personaName: turn.persona.name,
          text: answer,
        });
      }
    } catch (error) {
      this.ports.warn(
        `call assistant turn not kept: ${error instanceof Error ? error.name : "error"}`,
      );
    }
  }
}
