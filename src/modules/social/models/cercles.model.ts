import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import {
  CERCLE_DESCRIPTION_MAX,
  CERCLE_INVITES_MAX,
  CERCLE_MEMBERS_MAX,
  CERCLE_NAME_MAX,
  cercleRoles,
  cercleVisibilities,
} from "../cercles.rules";
import { GROUP_COLORS } from "../groups.rules";

// A Cercle: a community of up to 500 members with text channels
// (`cercleChannels`). Public ones are listed in the Explorer and free to join;
// private ones are joined through an invitation link. Members are ids and a
// role (owner, moderator, member). `bannedIds` are the members a decision
// suspended: they cannot join again. `closedAt` is set by an administrator:
// a closed Cercle is gone for its members.
export const cercles = defineCollection({
  name: "cercles",
  schema: z.object({
    _id: z.string().min(1).max(40),
    name: z.string().trim().min(1).max(CERCLE_NAME_MAX),
    description: z.string().trim().max(CERCLE_DESCRIPTION_MAX).default(""),
    color: z.enum(GROUP_COLORS).default("primary"),
    visibility: z.enum(cercleVisibilities).default("PUBLIC"),
    // Only members who confirmed being 18 or older see or join it.
    adultsOnly: z.boolean().default(false),
    ownerId: accountId,
    members: z
      .array(
        z.object({
          memberId: accountId,
          role: z.enum(cercleRoles),
          joinedAt: z.date(),
        }),
      )
      .min(1)
      .max(CERCLE_MEMBERS_MAX),
    bannedIds: z.array(accountId).default([]),
    invites: z
      .array(
        z.object({
          tokenHash: z.string().length(64),
          expiresAt: z.date(),
          createdBy: accountId,
        }),
      )
      .max(CERCLE_INVITES_MAX)
      .default([]),
    closedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { "members.memberId": 1 }, name: "cercles_member" },
    { key: { ownerId: 1 }, name: "cercles_owner" },
    {
      key: { visibility: 1, closedAt: 1, _id: -1 },
      name: "cercles_explore",
    },
    { key: { "invites.tokenHash": 1 }, name: "cercles_invite", sparse: true },
  ],
});

export type CercleDocument = ReadDocumentOf<typeof cercles>;
