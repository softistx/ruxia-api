import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { CHANNEL_NAME_MAX } from "../cercles.rules";
import { ephemeralTimers } from "../ephemeral.rules";
import { GROUP_PERSONAS_MAX } from "../groups.rules";

// A text channel of a Cercle. Its messages are `directMessages` rows whose
// `conversationId` is this document's id (as a group's). The fields after
// `topic` carry the same names and shapes as a group's, so the message
// pipeline and the invited personas work on a channel unchanged.
export const cercleChannels = defineCollection({
  name: "cercleChannels",
  schema: z.object({
    _id: z.string().min(1).max(40),
    cercleId: z.string().min(1).max(40),
    name: z.string().min(1).max(CHANNEL_NAME_MAX),
    topic: z.string().max(120).default(""),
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
    lastMessageAt: z.date().nullable().default(null),
    lastMessageId: z.string().nullable().default(null),
    reads: z.record(z.string(), z.date()).default({}),
    mutedBy: z.array(accountId).default([]),
    // The timer the next messages are given (see `ephemeral.rules.ts`).
    ephemeral: z.enum(ephemeralTimers).default("OFF"),
  }),
  timestamps: true,
  actors,
  indexes: [{ key: { cercleId: 1, _id: 1 }, name: "cercle_channels_cercle" }],
});

export type CercleChannelDocument = ReadDocumentOf<typeof cercleChannels>;
