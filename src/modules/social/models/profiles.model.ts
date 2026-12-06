import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { BIO_MAX, HANDLE_PATTERN } from "../social.rules";

// A member's public face for the other members: the pseudo (`@handle`, unique,
// lower case) and a one-line bio. `_id` is the member's id, so a member has at
// most one profile. The name and the photo are the member's own (members, then
// Clavix); a profile holds neither. `handleChangedAt` is null until the pseudo
// changed once: the first choice is free, the next one waits 30 days.
export const profiles = defineCollection({
  name: "profiles",
  schema: z.object({
    _id: accountId,
    handle: z.string().regex(HANDLE_PATTERN),
    handleChangedAt: z.date().nullable().default(null),
    bio: z.string().max(BIO_MAX).default(""),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { handle: 1 }, unique: true, name: "profiles_handle_unique" },
  ],
});

export type ProfileDocument = ReadDocumentOf<typeof profiles>;
