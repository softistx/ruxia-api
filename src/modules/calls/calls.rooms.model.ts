import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "../../shared/actors";
import { assistantFields, callKinds } from "./calls.model";

export const roomStates = ["OPEN", "ENDED"] as const;
export type RoomState = (typeof roomStates)[number];

// Why a room is over: its last participant left, a moderator ended it for
// everyone, or it ran the relay's longest session.
export const roomEndReasons = ["EMPTY", "ENDED_FOR_ALL", "EXPIRED"] as const;
export type RoomEndReason = (typeof roomEndReasons)[number];

// A group call of a group or a channel (`conversationId`), at most one open
// per conversation. `present` is who is in it now (8 at most), `seen` when each
// last pinged, `attendees` who ever joined. The media runs through the Wavix
// relay (room `r-<id>`); this record is the signalling only.
export const callRooms = defineCollection({
  name: "callRooms",
  schema: z.object({
    _id: id(),
    conversationId: z.string(),
    // Set when the conversation is a Cercle's channel.
    cercleId: z.string().nullable().default(null),
    kind: z.enum(callKinds),
    state: z.enum(roomStates).default("OPEN"),
    startedBy: accountId,
    present: z.array(accountId).default([]),
    seen: z.record(z.string(), z.date()).default({}),
    attendees: z
      .array(z.object({ memberId: accountId, firstJoinedAt: z.date() }))
      .default([]),
    removedIds: z.array(accountId).default([]),
    endReason: z.enum(roomEndReasons).nullable().default(null),
    endedBy: accountId.nullable().default(null),
    endedAt: z.date().nullable().default(null),
    // Who shares their screen (one at a time), and since when.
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
  indexes: [
    {
      key: { conversationId: 1 },
      name: "call_rooms_one_open",
      unique: true,
      partialFilterExpression: { state: "OPEN" },
    },
    { key: { conversationId: 1, createdAt: -1 }, name: "call_rooms_history" },
    { key: { state: 1, updatedAt: 1 }, name: "call_rooms_state" },
    { key: { present: 1 }, name: "call_rooms_present" },
  ],
});

export type CallRoomDocument = ReadDocumentOf<typeof callRooms>;
