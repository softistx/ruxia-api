import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

export const friendshipStatuses = ["PENDING", "ACCEPTED"] as const;
export type FriendshipStatus = (typeof friendshipStatuses)[number];

// One document per pair of members: `_id` is the two ids in order
// (`pairKey`), so a pair cannot hold two. `requesterId` asked, `addresseeId`
// was asked; an accepted friendship keeps who asked. A declined or cancelled
// request, and a removed friendship, are deleted.
export const friendships = defineCollection({
  name: "friendships",
  schema: z.object({
    _id: z.string().min(3).max(80),
    requesterId: accountId,
    addresseeId: accountId,
    status: z.enum(friendshipStatuses),
    acceptedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { requesterId: 1, status: 1, createdAt: -1 },
      name: "friendships_requester",
    },
    {
      key: { addresseeId: 1, status: 1, createdAt: -1 },
      name: "friendships_addressee",
    },
  ],
});

export type FriendshipDocument = ReadDocumentOf<typeof friendships>;
