import {
  defineCollection,
  id,
  objectId,
  type ReadDocumentOf,
} from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { relationshipStages } from "../../personas/models";

// What a conversation keeps of its persona, so it stays readable when the
// persona is renamed or deleted (docs/spec.md, section 4.3).
export const personaSnapshot = z.object({
  name: z.string().min(1).max(80),
  avatarKey: z.string().max(64).nullable().default(null),
});

// Where the relationship between a companion and the member stands in one
// conversation: the stage, the score within it (an integer, -3 to 3) and the
// stage changes so far (the latest 50), which the thread shows as lines.
export const relationshipChange = z.object({
  from: z.enum(relationshipStages),
  to: z.enum(relationshipStages),
  at: z.date(),
});
export const relationshipState = z.object({
  stage: z.enum(relationshipStages),
  score: z.number().int().min(-3).max(3),
  updatedAt: z.date(),
  changes: z.array(relationshipChange).max(50).default([]),
});
export type RelationshipState = z.infer<typeof relationshipState>;

// A conversation between one member and one persona (docs/spec.md, section
// 4.4). Owned by one member (`ownerId`): nobody else reads it, the admin
// included. Its messages form a tree (`messages`); `activeLeafId` is the leaf
// of the branch shown, null while nothing was said. `activeRunId` is the
// assistant message being written (the run's id), null while idle.
// `archivedAt` and `projectId` name features of later slices and are
// stored as given.
export const conversations = defineCollection({
  name: "conversations",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    personaId: objectId(),
    personaSnapshot,
    modelId: z.string().min(1).max(200),
    title: z.string().max(120).nullable().default(null),
    // The owner's own marks (a conversation is its owner's alone, so no other
    // member ever sees them): pinned ones list first, and `lastReadAt` is when
    // the owner last read it (null before the marks existed: read).
    pinned: z.boolean().default(false),
    lastReadAt: z.date().nullable().default(null),
    // Set by the purge when it takes the conversation: a restore then misses.
    purgingAt: z.date().nullable().default(null),
    archivedAt: z.date().nullable().default(null),
    lastMessageAt: z.date(),
    activeLeafId: objectId().nullable().default(null),
    activeRunId: z.string().max(64).nullable().default(null),
    projectId: z.string().max(64).nullable().default(null),
    // The conversation's own scene: replaces the persona's scenario for this
    // conversation only. Null follows the persona's, whatever it becomes.
    scenario: z.string().max(2000).nullable().default(null),
    // A companion persona has one thread per member: "active" is it (at most
    // one per member and persona, a unique index), "retired" an older one a
    // migration kept stored but unlisted. Null for an assistant's.
    companion: z.enum(["active", "retired"]).nullable().default(null),
    // The relationship's state; null reads as the persona's start stage with
    // a score of 0, see `relationshipOf`.
    relationship: relationshipState.nullable().default(null),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [
    {
      key: { ownerId: 1, lastMessageAt: -1, _id: -1 },
      name: "conversations_owner_recent",
    },
    {
      key: { ownerId: 1, pinned: 1, lastMessageAt: -1, _id: -1 },
      name: "conversations_owner_pinned",
    },
    {
      key: { ownerId: 1, personaId: 1, lastMessageAt: -1, _id: -1 },
      name: "conversations_owner_persona",
    },
    {
      key: { ownerId: 1, title: "text" },
      name: "conversations_search",
      default_language: "none",
    },
    {
      key: { ownerId: 1, deletedAt: -1 },
      name: "conversations_trash",
      partialFilterExpression: { deletedAt: { $type: "date" } },
    },
    {
      key: { deletedAt: 1 },
      name: "conversations_deleted",
      partialFilterExpression: { deletedAt: { $type: "date" } },
    },
    {
      key: { ownerId: 1, personaId: 1 },
      name: "conversations_companion_thread",
      unique: true,
      partialFilterExpression: { companion: "active" },
    },
    {
      key: { activeRunId: 1 },
      name: "conversations_running",
      partialFilterExpression: { activeRunId: { $type: "string" } },
    },
  ],
});

export type ConversationDocument = ReadDocumentOf<typeof conversations>;
