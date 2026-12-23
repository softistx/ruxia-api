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
  type PersonaQuestion,
  personaAnswer,
} from "../social/services/persona-answer.service";
import {
  chatSetting,
  mayAsk,
  threadFilter,
} from "./calls.assistant.chat.utils";
import { type Live, liveAssistant, type Turns } from "./calls.assistant.live";
import { addressedTo, wakeNamesOf } from "./calls.assistant.rules";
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

export type Asked = {
  conversationId: string;
  // The group or channel's name, or null for a 1:1.
  name: string | null;
  memberIds: readonly string[];
  personaIds: readonly string[];
  adultsOnly: boolean;
  // The words that may call the assistant, who said them, and where.
  text: string;
  speakerId: string;
  threadRootId: string | null;
  // Whether they were said aloud in the call, rather than typed.
  spoken?: boolean;
  // What the assistant reads, without who refused AI.
  context: (
    refused: ReadonlySet<string>,
  ) => Promise<Pick<PersonaQuestion, "keep" | "lines">>;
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
    const ephemeral = group.ephemeral !== "OFF" || isEphemeral(message);
    return this.ask(
      liveAssistant(callRooms.raw as unknown as Turns, "OPEN", room),
      {
        conversationId: group._id,
        name: group.name,
        memberIds: group.members.map((m) => m.memberId),
        personaIds: group.personas.map((p) => p.personaId),
        adultsOnly: group.adultsOnly,
        ...this.typed(message, ephemeral),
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
    const ephemeral = conversation.ephemeral !== "OFF" || isEphemeral(message);
    return this.ask(
      liveAssistant(calls.raw as unknown as Turns, "ACTIVE", call),
      {
        conversationId: conversation._id,
        name: null,
        memberIds: conversation.memberIds,
        personaIds: [],
        adultsOnly: false,
        ...this.typed(message, ephemeral),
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

  private typed(message: DirectMessageDocument, ephemeral: boolean) {
    const id = String(message._id);
    return {
      text: this.ports.answering.unseal(id, message.body) ?? "",
      speakerId: message.senderId,
      threadRootId: message.threadRootId,
      context: async (refused: ReadonlySet<string>) => ({
        keep: threadFilter(id, ephemeral, refused),
      }),
    };
  }

  // The persona the words called, which answers in the background, else null.
  async ask(live: Live | null, asked: Asked) {
    if (!live) return null;
    const [oid] = personaIds([live.personaId]);
    const persona = oid
      ? await this.ports.mongo.db.personas.findById(oid)
      : undefined;
    if (!persona || (persona.mature && !asked.adultsOnly)) return null;
    if (!addressedTo(asked.text, wakeNamesOf(persona))) return null;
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
    const refused = await this.ports.optedOut(asked.memberIds);
    if (refused.has(asked.speakerId)) return;
    const text = await personaAnswer(this.ports.mongo, this.ports.answering, {
      persona,
      conversationId: asked.conversationId,
      threadRootId: asked.threadRootId,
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
          spoken: asked.spoken,
        }),
      ...(await asked.context(refused)),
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
