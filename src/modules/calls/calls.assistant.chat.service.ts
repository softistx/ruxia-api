import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { PersonaDocument } from "../personas";
import { isEphemeral } from "../social/ephemeral.rules";
import type { GroupPorts } from "../social/groups.integrity";
import type {
  DirectConversationDocument,
  DirectMessageDocument,
  GroupDocument,
} from "../social/models";
import type { DirectService } from "../social/services/direct.service";
import type { GroupMessagesService } from "../social/services/group-messages.service";
import type { GroupsService } from "../social/services/groups.service";
import {
  type PersonaAnswerPorts,
  personaAnswer,
} from "../social/services/persona-answer.service";
import { chatSetting, mayAsk } from "./calls.assistant.chat.utils";
import {
  ASSISTANT_TURNS_MAX,
  addressedTo,
  wakeNamesOf,
} from "./calls.assistant.rules";
import { personaIds } from "./calls.assistant.utils";

export type CallAssistantChatPorts = {
  mongo: AppMongo;
  answering: PersonaAnswerPorts;
  seal: GroupPorts["seal"];
  background: GroupPorts["background"];
  // The members who refused that their messages are processed by AI.
  optedOut: (ids: readonly string[]) => Promise<Set<string>>;
  groups: Pick<GroupsService, "load">;
  groupMessages: Pick<GroupMessagesService, "store">;
  direct: Pick<DirectService, "answer">;
};

// The live call or room holding an assistant.
type Live = {
  personaId: string;
  invitedBy: string;
  // Takes one of the call's turns; false once the cap is reached or the
  // assistant left or stopped writing.
  claim: () => Promise<boolean>;
  stillThere: () => Promise<boolean>;
};

// The two writes the turn count needs, over `calls` or `callRooms`.
type Turns = {
  updateOne: (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ) => Promise<{ matchedCount: number }>;
  findOne: (filter: Record<string, unknown>) => Promise<unknown>;
};

type Held = {
  _id: ObjectId;
  assistantPersonaId?: string | null;
  assistantBy?: string | null;
  assistantWrites?: boolean;
};

type Asked = {
  conversationId: string;
  // The group or channel's name, or null for a 1:1.
  name: string | null;
  memberIds: readonly string[];
  personaIds: readonly string[];
  adultsOnly: boolean;
  ephemeral: boolean;
  message: DirectMessageDocument;
  store: (answer: {
    _id: ObjectId;
    body: string;
    personaId: string;
    personaName: string;
  }) => Promise<unknown>;
};

// The answers being written, one per assistant and conversation at a time (in
// this process).
const running = new Set<string>();

// The assistant of a call answering, in writing, a message of the call's
// conversation that names it. Paid by the member who invited it.
export class CallAssistantChatService {
  constructor(private readonly ports: CallAssistantChatPorts) {}

  // After a message in a group or a channel: the persona the message called,
  // which answers in the background, else null.
  async inGroup(
    group: GroupDocument,
    message: DirectMessageDocument,
  ): Promise<string | null> {
    if (!mayAsk(message)) return null;
    const { callRooms } = this.ports.mongo.db;
    const [room] = await callRooms.findMany({
      filter: { conversationId: group._id, state: "OPEN" },
      limit: 1,
    });
    return this.asked(
      this.live(callRooms.raw as unknown as Turns, "OPEN", room),
      {
        conversationId: group._id,
        name: group.name,
        memberIds: group.members.map((m) => m.memberId),
        personaIds: group.personas.map((p) => p.personaId),
        adultsOnly: group.adultsOnly,
        ephemeral: group.ephemeral !== "OFF" || isEphemeral(message),
        message,
        store: async (answer) => {
          const fresh = await this.ports.groups.load(group._id);
          if (!fresh) return;
          const { threadRootId } = message;
          await this.ports.groupMessages.store(
            fresh,
            { ...answer, kind: "TEXT", replyToId: null, threadRootId },
            room?.assistantBy ?? undefined,
          );
        },
      },
    );
  }

  // The same in a 1:1, while the two members are in a call.
  async inDirect(
    conversation: DirectConversationDocument,
    message: DirectMessageDocument,
  ): Promise<string | null> {
    if (!mayAsk(message)) return null;
    const [a, b] = conversation.memberIds;
    if (!a || !b) return null;
    const { calls } = this.ports.mongo.db;
    const [call] = await calls.findMany({
      filter: {
        state: "ACTIVE",
        $or: [
          { callerId: a, calleeId: b },
          { callerId: b, calleeId: a },
        ],
      },
      limit: 1,
    });
    return this.asked(
      this.live(calls.raw as unknown as Turns, "ACTIVE", call),
      {
        conversationId: conversation._id,
        name: null,
        memberIds: conversation.memberIds,
        personaIds: [],
        adultsOnly: false,
        ephemeral: conversation.ephemeral !== "OFF" || isEphemeral(message),
        message,
        store: async (answer) => {
          if (!call?.assistantBy) return;
          await this.ports.direct.answer(
            conversation._id,
            answer,
            call.assistantBy,
          );
        },
      },
    );
  }

  private live(
    turns: Turns,
    state: "OPEN" | "ACTIVE",
    doc: Held | undefined,
  ): Live | null {
    const personaId = doc?.assistantPersonaId;
    const invitedBy = doc?.assistantBy;
    if (!doc || !personaId || !invitedBy || doc.assistantWrites === false) {
      return null;
    }
    const still = {
      _id: doc._id,
      state,
      assistantPersonaId: personaId,
      assistantBy: invitedBy,
      assistantWrites: true,
    };
    return {
      personaId,
      invitedBy,
      claim: async () => {
        const taken = await turns.updateOne(
          { ...still, assistantTurns: { $lt: ASSISTANT_TURNS_MAX } },
          { $inc: { assistantTurns: 1 } },
        );
        return taken.matchedCount > 0;
      },
      stillThere: async () => Boolean(await turns.findOne(still)),
    };
  }

  private async asked(live: Live | null, asked: Asked) {
    if (!live) return null;
    const [oid] = personaIds([live.personaId]);
    const persona = oid
      ? await this.ports.mongo.db.personas.findById(oid)
      : undefined;
    if (!persona || (persona.mature && !asked.adultsOnly)) return null;
    const { message } = asked;
    const text = this.ports.answering.unseal(String(message._id), message.body);
    if (!addressedTo(text ?? "", wakeNamesOf(persona))) return null;
    const key = `${asked.conversationId}:${live.personaId}`;
    if (!running.has(key)) {
      running.add(key);
      this.ports.background.run("call assistant answer", async () => {
        try {
          await this.answer(live, persona, asked);
        } finally {
          running.delete(key);
        }
      });
    }
    return live.personaId;
  }

  private async answer(live: Live, persona: PersonaDocument, asked: Asked) {
    const { message } = asked;
    const refused = await this.ports.optedOut(asked.memberIds);
    if (refused.has(message.senderId)) return;
    const text = await personaAnswer(this.ports.mongo, this.ports.answering, {
      persona,
      conversationId: asked.conversationId,
      threadRootId: message.threadRootId,
      memberIds: asked.memberIds,
      personaIds: [...asked.personaIds, live.personaId],
      adultsOnly: asked.adultsOnly,
      payerId: live.invitedBy,
      user: asked.name === null ? "them" : "the group",
      setting: async (members) =>
        chatSetting({
          name: persona.name,
          conversation: asked.name,
          members,
        }),
      // A disappearing conversation gives no context: the question alone.
      // Nothing that disappears, and nobody who refused AI, is ever read.
      keep: (m) =>
        String(m._id) === String(message._id) ||
        (!asked.ephemeral &&
          !isEphemeral(m) &&
          (m.personaId !== null || !refused.has(m.senderId))),
      admit: live.claim,
      label: "call assistant answer",
    });
    if (text === "" || !(await live.stillThere())) return;
    const _id = new ObjectId();
    await asked.store({
      _id,
      body: this.ports.seal(String(_id), text.slice(0, 4000)),
      personaId: live.personaId,
      personaName: persona.name,
    });
  }
}
