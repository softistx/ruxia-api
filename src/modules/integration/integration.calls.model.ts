import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { callKinds } from "../calls/calls.model";

export const integrationCallRoles = ["HOST", "GUEST"] as const;
export type IntegrationCallRole = (typeof integrationCallRoles)[number];

// A MEETING is a call of 2 to 8 people who all publish; a CLASS is 1 to 250,
// where only the HOSTs publish and the GUESTs listen.
export const integrationCallModes = ["MEETING", "CLASS"] as const;
export type IntegrationCallMode = (typeof integrationCallModes)[number];

export const integrationCallStates = ["OPEN", "ENDED"] as const;
export type IntegrationCallState = (typeof integrationCallStates)[number];

// Why a call is over: its app ended it, or nobody joined for a day.
export const integrationCallEndReasons = ["REQUESTED", "EXPIRED"] as const;
export type IntegrationCallEndReason =
  (typeof integrationCallEndReasons)[number];

// Why a relay session ended: the person left, the connection dropped, the
// server closed it (floor taken back), or they were taken off the roster.
export const sessionEndReasons = [
  "LEFT",
  "DROPPED",
  "CLOSED",
  "REMOVED",
] as const;
export type SessionEndReason = (typeof sessionEndReasons)[number];

// One relay session of a participant, keyed by the relay's session id. The
// relay's events are at-least-once and unordered, so either time may arrive
// first: `openedAt` is null until `session.opened` is seen, `closedAt` null
// while it is open.
export const integrationCallSession = z.object({
  id: z.string().min(1).max(200),
  openedAt: z.date().nullable().default(null),
  closedAt: z.date().nullable().default(null),
  reason: z.enum(sessionEndReasons).nullable().default(null),
});
export type IntegrationCallSession = z.infer<typeof integrationCallSession>;

export const integrationCallParticipant = z.object({
  // The relay participant id, derived from (iss, sub): never sent by a client.
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  displayName: z.string().min(1).max(80),
  role: z.enum(integrationCallRoles),
  // When a token was first / last minted for them; null before any.
  firstJoinAt: z.date().nullable().default(null),
  lastJoinAt: z.date().nullable().default(null),
  // The relay sessions the relay told of (`session.opened` / `session.closed`),
  // 200 at most kept, oldest first; empty before any and for older calls.
  sessions: z.array(integrationCallSession).max(200).default([]),
});
export type IntegrationCallParticipant = z.infer<
  typeof integrationCallParticipant
>;
// What the GraphQL type `IntegrationCallParticipant` maps to (codegen), with
// the sessions its `connected` fields read.
export type IntegrationCallParticipantDocument = IntegrationCallParticipant;

export const callMedia = ["AUDIO", "VIDEO", "SCREEN"] as const;
export type CallMedia = (typeof callMedia)[number];

// A raised hand of a class, oldest first.
export const integrationCallHand = z.object({
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  raisedAt: z.date(),
});
export type IntegrationCallHand = z.infer<typeof integrationCallHand>;

// A GUEST a HOST let publish: what they may send, and since when.
export const integrationCallFloor = z.object({
  key: z.string().min(1),
  iss: z.string().min(1).max(200),
  sub: z.string().min(1).max(200),
  media: z.array(z.enum(callMedia)).min(1).max(3),
  since: z.date(),
});
export type IntegrationCallFloor = z.infer<typeof integrationCallFloor>;

// A call between users of a consumer app, run on the Wavix relay in a room of
// its own (`i-<appId>-<callId>`). Metadata only: who, when each joined, when it
// ended. No media and no recording is stored. `(appId, namespace, ref)` is
// unique: the consumer's own reference makes the creation idempotent.
export const integrationCalls = defineCollection({
  name: "integrationCalls",
  schema: z.object({
    _id: id(),
    appId: z.string().min(1),
    namespace: z.string().min(1).max(64),
    ref: z.string().min(1).max(200),
    kind: z.enum(callKinds),
    mode: z.enum(integrationCallModes).default("MEETING"),
    state: z.enum(integrationCallStates).default("OPEN"),
    endReason: z.enum(integrationCallEndReasons).nullable().default(null),
    participants: z.array(integrationCallParticipant).min(1).max(250),
    // Whether the call has a chat (`integration.calls.chat.service.ts`).
    chat: z.boolean().default(false),
    // A CLASS only: who asks to speak (oldest first) and which GUESTs hold the
    // floor (6 at most). Empty for a MEETING and for older calls.
    hands: z.array(integrationCallHand).max(250).default([]),
    floor: z.array(integrationCallFloor).max(6).default([]),
    // The first token minted for any participant; null before any.
    firstJoinAt: z.date().nullable().default(null),
    // The last token minted, or the creation: what the 24 h expiry counts from.
    activeAt: z.date(),
    endedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { appId: 1, namespace: 1, ref: 1 },
      name: "integration_calls_ref",
      unique: true,
    },
    {
      key: { appId: 1, namespace: 1, createdAt: -1 },
      name: "integration_calls_list",
    },
    { key: { state: 1, activeAt: 1 }, name: "integration_calls_expiry" },
  ],
});

export type IntegrationCallDocument = ReadDocumentOf<typeof integrationCalls>;
