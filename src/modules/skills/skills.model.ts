import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

export const skillVisibilities = ["private", "team"] as const;
export type SkillVisibility = (typeof skillVisibilities)[number];

// A reference file of a skill: plain text the model may read with the
// instructions (v1 keeps text only, no upload).
export const skillFile = z.object({
  name: z.string().trim().min(1).max(80),
  text: z.string().min(1).max(20_000),
});
export type SkillFile = z.infer<typeof skillFile>;

// A skill: a named way of working that an assistant applies when the member's
// message matches its `description` (or when the member forces it). Owned by
// one member (`ownerId`); `visibility: team` shares it read-only. Soft deleted:
// `deletedAt` hides it, and an assistant that still names it simply skips it.
// v1 has no tools of its own: the assistant's tools apply.
export const skills = defineCollection({
  name: "skills",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    name: z.string().trim().min(1).max(80),
    // When to use it: what the automatic choice reads.
    description: z.string().trim().min(1).max(500),
    instructions: z.string().min(1).max(8000),
    files: z.array(skillFile).max(5).default([]),
    visibility: z.enum(skillVisibilities).default("private"),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [
    { key: { ownerId: 1, updatedAt: -1, _id: 1 }, name: "skills_owner" },
    { key: { visibility: 1, updatedAt: -1, _id: 1 }, name: "skills_team" },
  ],
});

export type SkillDocument = ReadDocumentOf<typeof skills>;
