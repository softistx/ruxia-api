import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { MEMORY_TEXT_MAX } from "../groups.rules";

// What an invited persona remembers of one group: its own memory of that
// group, kept apart from the persona's private memory with its owner
// (`memoryItems`), which the group never reads or writes. A group admin keeps
// it (a fact per row).
export const groupMemories = defineCollection({
  name: "groupMemories",
  schema: z.object({
    _id: id(),
    groupId: z.string().min(1).max(40),
    personaId: z.string().min(1).max(40),
    text: z.string().trim().min(1).max(MEMORY_TEXT_MAX),
    addedBy: accountId,
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { groupId: 1, personaId: 1, _id: 1 }, name: "group_memories_one" },
  ],
});

export type GroupMemoryDocument = ReadDocumentOf<typeof groupMemories>;
