import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

export const callKinds = ["AUDIO", "VIDEO"] as const;
export type CallKind = (typeof callKinds)[number];

export const callStates = [
  "RINGING",
  "ACTIVE",
  "ENDED",
  "DECLINED",
  "MISSED",
  "CANCELLED",
] as const;
export type CallState = (typeof callStates)[number];

// Why a call is over: a party hung up, the callee declined, the caller gave
// up while it rang, or nobody answered in time.
export const callEndReasons = [
  "HANGUP",
  "DECLINED",
  "CANCELLED",
  "MISSED",
] as const;
export type CallEndReason = (typeof callEndReasons)[number];

// The assistant invited into a call: which persona, who invited it (and pays
// for it), and how it answers. Unset when it leaves.
export const assistantFields = {
  assistantPersonaId: z.string().nullable().default(null),
  assistantBy: accountId.nullable().default(null),
  assistantSince: z.date().nullable().default(null),
  // The session of its agent, never shown.
  assistantSessionId: z.string().nullable().default(null),
  assistantVoice: z.boolean().default(false),
  assistantWrites: z.boolean().default(true),
  assistantTurns: z.number().int().default(0),
};

// A person-to-person call between two friends: who rang whom, the kind, how
// it went. The media runs through the Wavix relay (room `c-<id>`); this record
// is the signalling only. A call rings at most `RING_SECONDS`, then it is
// MISSED (on the next read and by the sweep).
export const calls = defineCollection({
  name: "calls",
  schema: z.object({
    _id: id(),
    callerId: accountId,
    calleeId: accountId,
    kind: z.enum(callKinds),
    state: z.enum(callStates).default("RINGING"),
    endReason: z.enum(callEndReasons).nullable().default(null),
    answeredAt: z.date().nullable().default(null),
    endedAt: z.date().nullable().default(null),
    // Who shares their screen, and since when; unset once the call is over.
    sharerId: accountId.nullable().default(null),
    sharingSince: z.date().nullable().default(null),
    // Who turned transcription on, since when, and the agent's session (never
    // shown); unset once it is off.
    transcriptionBy: accountId.nullable().default(null),
    transcribingSince: z.date().nullable().default(null),
    transcriberSessionId: z.string().nullable().default(null),
    // The captions each member reads, by language: none means no captions.
    captions: z.record(z.string(), z.string()).default({}),
    // How many sentences the call's transcript holds, against its cap.
    transcriptSentences: z.number().int().default(0),
    ...assistantFields,
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { callerId: 1, state: 1, createdAt: -1 }, name: "calls_caller" },
    { key: { calleeId: 1, state: 1, createdAt: -1 }, name: "calls_callee" },
    { key: { state: 1, createdAt: 1 }, name: "calls_state" },
  ],
});

export type CallDocument = ReadDocumentOf<typeof calls>;
