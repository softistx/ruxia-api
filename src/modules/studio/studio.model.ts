import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

export const studioKinds = ["assistant", "skill", "template"] as const;
export type StudioKind = (typeof studioKinds)[number];

// An AI draft of an assistant, a skill or a message template, kept until the
// member saves it (which creates the real item and removes the draft) or the
// purge takes it, 30 days after its last change. Owner-only. `fields` holds
// the generated texts by name (the names each kind has are in
// `studio.rules.ts`). Hard deleted: a draft has no restore.
export const studioDrafts = defineCollection({
  name: "studioDrafts",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    kind: z.enum(studioKinds),
    brief: z.string().min(1).max(2000),
    fields: z.record(z.string(), z.string()).default({}),
  }),
  timestamps: true,
  optimisticLock: true,
  actors,
  indexes: [
    { key: { ownerId: 1, updatedAt: -1, _id: 1 }, name: "studioDrafts_owner" },
    { key: { updatedAt: 1 }, name: "studioDrafts_purge" },
  ],
});

export type StudioDraftDocument = ReadDocumentOf<typeof studioDrafts>;
