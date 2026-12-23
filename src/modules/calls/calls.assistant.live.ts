import type { ObjectId } from "mongodb";
import { ASSISTANT_TURNS_MAX } from "./calls.assistant.rules";

// The live call or room holding an assistant.
export type Live = {
  personaId: string;
  invitedBy: string;
  // Takes one of the call's turns; false once the cap is reached or the
  // assistant left or stopped writing.
  claim: () => Promise<boolean>;
  stillThere: () => Promise<boolean>;
};

// The two writes the turn count needs, over `calls` or `callRooms`.
export type Turns = {
  updateOne: (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ) => Promise<{ matchedCount: number }>;
  findOne: (filter: Record<string, unknown>) => Promise<unknown>;
};

export type Held = {
  _id: ObjectId;
  assistantPersonaId?: string | null;
  assistantBy?: string | null;
  assistantWrites?: boolean;
};

// The assistant of a call that may answer in writing, or null.
export function liveAssistant(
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
