import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "../../shared/actors";
import { transcriptCallTypes } from "./calls.transcripts.model";

// One turn spoken to an assistant in a call: what was said to it and what it
// answered, both sealed. Kept 7 days, so that a follow-up knows what came
// before; it also goes with the account of the speaker or of the inviter.
export const callAssistantTurns = defineCollection({
  name: "callAssistantTurns",
  schema: z.object({
    _id: id(),
    callId: z.string(),
    callType: z.enum(transcriptCallTypes),
    speakerId: accountId,
    inviterId: accountId,
    personaId: z.string(),
    sessionId: z.string(),
    turn: z.number().int(),
    said: z.string(),
    answer: z.string(),
    expiresAt: z.date(),
  }),
  timestamps: true,
  indexes: [
    { key: { callId: 1, _id: 1 }, name: "call_assistant_turns_call" },
    { key: { speakerId: 1 }, name: "call_assistant_turns_speaker" },
    { key: { inviterId: 1 }, name: "call_assistant_turns_inviter" },
    {
      key: { expiresAt: 1 },
      name: "call_assistant_turns_expiry",
      expireAfterSeconds: 0,
    },
  ],
});
