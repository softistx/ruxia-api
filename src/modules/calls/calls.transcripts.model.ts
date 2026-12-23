import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "../../shared/actors";

export const transcriptCallTypes = ["CALL", "ROOM"] as const;
export type TranscriptCallType = (typeof transcriptCallTypes)[number];

// One sentence heard in a transcribed call or group call: who said it, in which
// language, sealed. It goes with its conversation (the group or channel, the
// pair of a 1:1 call) and with the speaker's account.
export const callTranscripts = defineCollection({
  name: "callTranscripts",
  schema: z.object({
    _id: id(),
    callId: z.string(),
    callType: z.enum(transcriptCallTypes),
    conversationId: z.string(),
    speakerId: accountId,
    // The order of the call's sentences, from 1.
    seq: z.number().int(),
    // The agent's session and its name for the sentence: a retry is the same.
    sessionId: z.string(),
    segmentId: z.string(),
    language: z.string(),
    text: z.string(),
    startedAt: z.date(),
    // Sealed translations of `text`, by language.
    translations: z.record(z.string(), z.string()).default({}),
    // When the row goes by itself; null once the call's summary message holds
    // it (`CallSummaries`), so a summary never posted leaves nothing forever.
    expiresAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { callId: 1, seq: 1 },
      name: "call_transcripts_order",
      unique: true,
    },
    {
      key: { callId: 1, sessionId: 1, segmentId: 1 },
      name: "call_transcripts_segment",
      unique: true,
    },
    {
      key: { conversationId: 1, startedAt: 1 },
      name: "call_transcripts_conversation",
    },
    { key: { speakerId: 1 }, name: "call_transcripts_speaker" },
    {
      key: { expiresAt: 1 },
      name: "call_transcripts_orphans",
      expireAfterSeconds: 0,
    },
  ],
});
