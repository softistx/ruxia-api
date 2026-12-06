import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

// A member blocks another: `_id` is `blocker:blocked`, so a pair is blocked
// once. A block hides each from the other (profile, requests, links).
export const blocks = defineCollection({
  name: "blocks",
  schema: z.object({
    _id: z.string().min(3).max(80),
    blockerId: accountId,
    blockedId: accountId,
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { blockerId: 1, createdAt: -1 }, name: "blocks_blocker" },
    { key: { blockedId: 1 }, name: "blocks_blocked" },
  ],
});

export type BlockDocument = ReadDocumentOf<typeof blocks>;
