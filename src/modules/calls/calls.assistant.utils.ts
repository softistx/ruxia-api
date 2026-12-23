import { ObjectId } from "mongodb";

// The participant id the assistant's agent publishes under.
export const AGENT_USER = "agent";

// The fields a `$unset` takes to end a call's assistant, in the same write as
// whatever ends it.
export const assistantUnset = {
  assistantPersonaId: "",
  assistantBy: "",
  assistantSince: "",
  assistantSessionId: "",
  assistantVoice: "",
  assistantWrites: "",
  assistantTurns: "",
} as const;

export type AssistantField = keyof typeof assistantUnset;
export const assistantFieldNames = Object.keys(
  assistantUnset,
) as AssistantField[];

// The database ids of those that look like one.
export const personaIds = (ids: readonly string[]) =>
  ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

// The assistant a call or group call holds, as it was read.
export const assistantOf = (doc: {
  assistantPersonaId?: string | null;
  assistantBy?: string | null;
  assistantSessionId?: string | null;
}) => ({
  personaId: doc.assistantPersonaId ?? null,
  by: doc.assistantBy ?? null,
  sessionId: doc.assistantSessionId ?? null,
});

// The names the voice agent can listen for: 1 to 4 of 2 to 40 characters.
export const addressNames = (names: readonly string[]) =>
  names.filter((name) => name.length >= 2 && name.length <= 40).slice(0, 4);
