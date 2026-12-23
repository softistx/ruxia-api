import { ObjectId } from "mongodb";
import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import { assistantTurnSealer } from "../../config/transcripts";
import {
  type AssistantTurn,
  CallAssistantBrain,
  transcriptRoomOf,
} from "../calls";
import { type ModelAdapters, SpendRecorder } from "../conversations";
import type { Services } from "../services";
import { AiSettingsService } from "../social/services/ai-settings.service";
import type { BrainService, BrainTurn } from "../voice";

type Deps = {
  // The services of one member, as that member.
  servicesOf: (memberId: string) => Services;
  adapters: Pick<ModelAdapters, "adapterFor">;
  now: () => Date;
  warn: (message: string) => void;
};

function assistantBrain({ servicesOf, adapters, now, warn }: Deps) {
  const recorder = new SpendRecorder(appMongo, warn, now);
  return new CallAssistantBrain({
    mongo: appMongo,
    seal: assistantTurnSealer.seal,
    unseal: assistantTurnSealer.unseal,
    adapters,
    now,
    warn,
    optedOut: (ids) => new AiSettingsService(appMongo, null).optedOut(ids),
    inviter: (memberId) => {
      const services = servicesOf(memberId);
      return {
        models: services.models,
        withinBudget: (provider) =>
          services.budgets.withinBudget(memberId, provider),
        spend: (model, usage) => recorder.record(memberId, model, usage),
        group: (id) => services.groups.load(id),
        names: (ids) => services.members.namesOf(ids),
        post: async ({ callType, conversationId, text, ...persona }) => {
          const _id = new ObjectId();
          const values = {
            _id,
            body: directSealer.seal(String(_id), text.slice(0, 4000)),
            ...persona,
          };
          if (callType === "CALL") {
            await services.direct.answer(conversationId, values, memberId);
            return;
          }
          const group = await services.groups.load(conversationId);
          if (!group) return;
          await services.groupMessages.store(
            group,
            { ...values, kind: "TEXT", replyToId: null, threadRootId: null },
            memberId,
          );
        },
      };
    },
  });
}

type RoomTurn = { call: AssistantTurn | null } | { conversation: BrainTurn };

// One brain route for two agents: a call's room (`c-`, `r-`) is its
// assistant's, any other room is a voice conversation's.
export function roomBrain(conversations: BrainService, deps: Deps) {
  const calls = assistantBrain(deps);
  return {
    async begin(
      body: unknown,
    ): Promise<{ turn: RoomTurn } | { refused: string }> {
      const room = (body as { room?: unknown } | null | undefined)?.room;
      if (typeof room === "string" && transcriptRoomOf(room)) {
        return { turn: { call: (await calls.begin(body)).turn } };
      }
      const begun = await conversations.begin(body);
      return "refused" in begun
        ? begun
        : { turn: { conversation: begun.turn } };
    },
    stream(turn: RoomTurn, signal: AbortSignal) {
      return "call" in turn
        ? calls.stream(turn.call, signal)
        : conversations.stream(turn.conversation, signal);
    },
  };
}
