import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { generationKinds } from "./generations.model";

// A text in both languages: the provided templates are translated, a member's
// own carries the same text twice (they wrote it in one language).
export const bilingual = (max: number) =>
  z.object({
    fr: z.string().trim().min(1).max(max),
    en: z.string().trim().min(1).max(max),
  });

// The most templates one member keeps.
export const MAX_TEMPLATES = 50;

// A starting point for a generation: a label and the text it prefills the
// request with. `ownerId` is null for a provided template (`slug` names it,
// seeded by a migration); a member's own has an owner and no slug.
export const generationTemplates = defineCollection({
  name: "generationTemplates",
  schema: z.object({
    _id: id(),
    ownerId: accountId.nullable().default(null),
    slug: z.string().max(60).nullable().default(null),
    kind: z.enum(generationKinds).default("text"),
    labels: bilingual(80),
    prompts: bilingual(2000),
  }),
  timestamps: true,
  softDelete: true,
  actors,
  indexes: [
    { key: { ownerId: 1, _id: 1 }, name: "generation_templates_owner" },
    {
      key: { slug: 1 },
      unique: true,
      name: "generation_templates_slug",
      partialFilterExpression: { slug: { $type: "string" } },
    },
  ],
});

export type GenerationTemplateDocument = ReadDocumentOf<
  typeof generationTemplates
>;
