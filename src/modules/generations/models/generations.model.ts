import {
  defineCollection,
  id,
  objectId,
  type ReadDocumentOf,
} from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { messageUsage } from "../../conversations/models";

export const generationKinds = ["text", "image-prompt"] as const;
export type GenerationKind = (typeof generationKinds)[number];

export const generationCreativities = [
  "faithful",
  "balanced",
  "creative",
] as const;

// The longest history one generation keeps: every regeneration and refinement
// adds a version.
export const MAX_VERSIONS = 30;

// One text the studio wrote: what a regeneration or a refinement adds. The
// translation is the member's-language reading of an image prompt (written in
// English); `instruction` is what the member asked a refinement to change.
export const generationVersion = z.object({
  text: z.string().max(40_000),
  translation: z.string().max(40_000).nullable().default(null),
  instruction: z.string().max(2000).nullable().default(null),
  createdAt: z.date(),
  usage: messageUsage,
});
export type GenerationVersion = z.infer<typeof generationVersion>;

// A free-form text the member asked for, with its history: a request, the
// context it was written with (a persona, a template) and every version.
// Owned by one member; deleted softly (`deletedAt`).
export const generations = defineCollection({
  name: "generations",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    title: z.string().trim().min(1).max(120),
    request: z.string().trim().min(1).max(4000),
    personaId: objectId().nullable().default(null),
    templateId: objectId().nullable().default(null),
    kind: z.enum(generationKinds).default("text"),
    // The model that wrote it, as the catalogue names it.
    modelId: z.string().min(1).max(200),
    creativity: z.enum(generationCreativities).default("balanced"),
    mature: z.boolean().default(false),
    versions: z.array(generationVersion).min(1).max(MAX_VERSIONS),
  }),
  timestamps: true,
  softDelete: true,
  actors,
  indexes: [
    { key: { ownerId: 1, updatedAt: -1, _id: 1 }, name: "generations_owner" },
  ],
});

export type GenerationDocument = ReadDocumentOf<typeof generations>;
