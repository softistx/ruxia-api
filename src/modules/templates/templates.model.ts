import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";

export const templateVisibilities = ["private", "team"] as const;
export type TemplateVisibility = (typeof templateVisibilities)[number];

// A message template: a named text with `{variable}` placeholders a member
// fills in before sending. Owned by one member (`ownerId`); `visibility: team`
// shares it read-only. Soft deleted: `deletedAt` hides it.
export const messageTemplates = defineCollection({
  name: "messageTemplates",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    name: z.string().trim().min(1).max(80),
    body: z.string().min(1).max(8000),
    visibility: z.enum(templateVisibilities).default("private"),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [
    {
      key: { ownerId: 1, updatedAt: -1, _id: 1 },
      name: "messageTemplates_owner",
    },
    {
      key: { visibility: 1, updatedAt: -1, _id: 1 },
      name: "messageTemplates_team",
    },
  ],
});

export type MessageTemplateDocument = ReadDocumentOf<typeof messageTemplates>;
