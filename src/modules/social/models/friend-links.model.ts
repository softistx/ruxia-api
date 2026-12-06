import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

// A link or QR code a member shares to be added as a friend. Only the token's
// SHA-256 is kept: the token is shown once, when it is made. It works until
// `expiresAt` (7 days).
export const friendLinks = defineCollection({
  name: "friendLinks",
  schema: z.object({
    _id: id(),
    tokenHash: z.string().length(64),
    memberId: accountId,
    expiresAt: z.date(),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { tokenHash: 1 }, unique: true, name: "friend_links_token" },
    { key: { memberId: 1, expiresAt: -1 }, name: "friend_links_member" },
  ],
});

export type FriendLinkDocument = ReadDocumentOf<typeof friendLinks>;
