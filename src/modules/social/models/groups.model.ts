import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { ephemeralTimers } from "../ephemeral.rules";
import {
  GROUP_COLORS,
  GROUP_INVITES_MAX,
  GROUP_MEMBERS_MAX,
  GROUP_NAME_MAX,
  GROUP_PERSONAS_MAX,
  groupRoles,
} from "../groups.rules";

// A private group of members (up to 100). Members are ids and a role: the name
// and photo of a member are read live from the members, never stored here. An
// invited persona keeps its id and the member who invited it (who pays for its
// answers). The group's messages are `directMessages` rows whose
// `conversationId` is this document's id. `reads` holds, per member, the
// instant up to which they read the group.
export const groups = defineCollection({
  name: "groups",
  schema: z.object({
    _id: z.string().min(1).max(40),
    name: z.string().trim().min(1).max(GROUP_NAME_MAX),
    color: z.enum(GROUP_COLORS).default("primary"),
    // Only members who confirmed being 18 or older see or join it.
    adultsOnly: z.boolean().default(false),
    members: z
      .array(
        z.object({
          memberId: accountId,
          role: z.enum(groupRoles),
          joinedAt: z.date(),
        }),
      )
      .min(1)
      .max(GROUP_MEMBERS_MAX),
    personas: z
      .array(
        z.object({
          personaId: z.string().min(1).max(40),
          invitedBy: accountId,
          respondsToAll: z.boolean().default(false),
          addedAt: z.date(),
        }),
      )
      .max(GROUP_PERSONAS_MAX)
      .default([]),
    // Invitation links: only the token's hash is stored.
    invites: z
      .array(
        z.object({
          tokenHash: z.string().length(64),
          expiresAt: z.date(),
          createdBy: accountId,
        }),
      )
      .max(GROUP_INVITES_MAX)
      .default([]),
    lastMessageAt: z.date().nullable().default(null),
    lastMessageId: z.string().nullable().default(null),
    reads: z.record(z.string(), z.date()).default({}),
    // The members who muted the group: no notice but a mention.
    mutedBy: z.array(accountId).default([]),
    // The timer the next messages are given (see `ephemeral.rules.ts`).
    ephemeral: z.enum(ephemeralTimers).default("OFF"),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { "members.memberId": 1, lastMessageAt: -1 },
      name: "groups_member",
    },
    { key: { "invites.tokenHash": 1 }, name: "groups_invite", sparse: true },
  ],
});

export type GroupDocument = ReadDocumentOf<typeof groups>;
