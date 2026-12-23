import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { GroupPorts } from "../social/groups.integrity";
import type { DirectService } from "../social/services/direct.service";
import type { GroupMessagesService } from "../social/services/group-messages.service";
import type { GroupsService } from "../social/services/groups.service";
import type {
  Asked,
  CallAssistantChatService,
} from "./calls.assistant.chat.service";
import {
  CAPTION_CONTEXT_LINES,
  spokenLines,
} from "./calls.assistant.chat.utils";
import { liveAssistant, type Turns } from "./calls.assistant.live";
import type { HeardLine } from "./calls.transcripts.rules";

export type CallAssistantCaptionsPorts = {
  mongo: AppMongo;
  chat: Pick<CallAssistantChatService, "ask">;
  names: GroupPorts["names"];
  // Opens a transcript sentence, its id as the context.
  unsealLine: (context: string, sealed: string) => string | null;
  groups: Pick<GroupsService, "load">;
  groupMessages: Pick<GroupMessagesService, "store">;
  direct: Pick<DirectService, "answer">;
};

type Where = Pick<
  Asked,
  | "conversationId"
  | "name"
  | "memberIds"
  | "personaIds"
  | "adultsOnly"
  | "store"
> & { ephemeral: boolean };

// The assistant of a call answering, in writing, a sentence of the transcript
// that names it. A voiced assistant answers aloud itself, so it is left alone.
export class CallAssistantCaptionsService {
  constructor(private readonly ports: CallAssistantCaptionsPorts) {}

  // The persona the sentence called, else null. Built for the speaker.
  async heard(line: HeardLine): Promise<string | null> {
    return line.callType === "CALL" ? this.inCall(line) : this.inRoom(line);
  }

  private async inRoom(line: HeardLine) {
    const { callRooms } = this.ports.mongo.db;
    const room = await callRooms.findById(line.callId);
    if (room?.state !== "OPEN" || room.assistantVoice) return null;
    const group = await this.ports.groups.load(room.conversationId);
    if (!group) return null;
    const memberIds = group.members.map((m) => m.memberId);
    if (!memberIds.includes(line.speakerId)) return null;
    const turns = callRooms.raw as unknown as Turns;
    return this.ask(line, liveAssistant(turns, "OPEN", room), {
      conversationId: group._id,
      name: group.name,
      memberIds,
      personaIds: group.personas.map((p) => p.personaId),
      adultsOnly: group.adultsOnly,
      ephemeral: group.ephemeral !== "OFF",
      store: async (answer) => {
        const fresh = await this.ports.groups.load(group._id);
        if (!fresh) return;
        await this.ports.groupMessages.store(
          fresh,
          { ...answer, kind: "TEXT", replyToId: null, threadRootId: null },
          room.assistantBy ?? undefined,
        );
      },
    });
  }

  private async inCall(line: HeardLine) {
    const { calls, directConversations } = this.ports.mongo.db;
    const call = await calls.findById(line.callId);
    if (call?.state !== "ACTIVE" || call.assistantVoice) return null;
    const conversation = await directConversations.findById(
      line.conversationId,
    );
    if (!conversation) return null;
    const turns = calls.raw as unknown as Turns;
    return this.ask(line, liveAssistant(turns, "ACTIVE", call), {
      conversationId: conversation._id,
      name: null,
      memberIds: conversation.memberIds,
      personaIds: [],
      adultsOnly: false,
      ephemeral: conversation.ephemeral !== "OFF",
      store: async (answer) => {
        if (!call.assistantBy) return;
        await this.ports.direct.answer(
          conversation._id,
          answer,
          call.assistantBy,
        );
      },
    });
  }

  private ask(
    line: HeardLine,
    live: ReturnType<typeof liveAssistant>,
    { ephemeral, ...where }: Where,
  ) {
    return this.ports.chat.ask(live, {
      ...where,
      text: line.text,
      speakerId: line.speakerId,
      threadRootId: null,
      spoken: true,
      context: async (refused) => ({
        lines: await this.context(line, where.memberIds, ephemeral, refused),
      }),
    });
  }

  private async context(
    line: HeardLine,
    memberIds: readonly string[],
    ephemeral: boolean,
    refused: ReadonlySet<string>,
  ) {
    const { callTranscripts } = this.ports.mongo.db;
    const asked = await callTranscripts.findById(new ObjectId(line.lineId));
    if (!asked) return [];
    const found = await callTranscripts.findMany({
      filter: { callId: line.callId, seq: { $lte: asked.seq } },
      sort: { seq: -1 },
      limit: CAPTION_CONTEXT_LINES,
    });
    const names = await this.ports.names([...memberIds]);
    return spokenLines({
      found,
      askedId: line.lineId,
      ephemeral,
      refused,
      names: new Map(names.map((n) => [n.id, n.name])),
      unseal: this.ports.unsealLine,
    });
  }
}
