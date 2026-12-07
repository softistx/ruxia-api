import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

// The live voice session of a conversation (one per room): the minimal record
// the brain endpoint reads to check that the agent talking to it was started
// for that conversation and for that member. `agentSessionId` is the agent's
// own id for the session (to stop it); `expiresAt` is when the record stops
// counting (a session lasts at most `VOICE_SESSION_SECONDS`).
export const voiceSessions = defineCollection({
  name: "voiceSessions",
  schema: z.object({
    _id: id(),
    conversationId: z.string().min(1).max(64),
    ownerId: accountId,
    room: z.string().min(1).max(100),
    agentSessionId: z.string().min(1).max(200),
    // The language the agent listens and speaks in, and the persona's voice
    // (null when it has none): what the session was started with.
    language: z.enum(["fr", "en"]),
    voice: z.string().max(100).nullable(),
    startedAt: z.date(),
    expiresAt: z.date(),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { room: 1 }, name: "voice_sessions_room", unique: true },
    { key: { ownerId: 1, startedAt: -1 }, name: "voice_sessions_owner" },
  ],
});

export type VoiceSessionDocument = ReadDocumentOf<typeof voiceSessions>;
