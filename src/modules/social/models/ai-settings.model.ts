import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

// A member's choices for the AI helpers of the messaging (catch-up, live
// translation, reply co-pilot): whether their own messages may be processed
// (on until changed), the language messages are translated into (null: the
// interface's language) and the conversations translated automatically.
// `_id` is the member's id.
export const aiSettings = defineCollection({
  name: "aiSettings",
  schema: z.object({
    _id: accountId,
    allowProcessing: z.boolean().default(true),
    language: z.string().max(12).nullable().default(null),
    autoTranslate: z.array(z.string().max(80)).max(200).default([]),
  }),
  timestamps: true,
  actors,
});

export type AiSettingsDocument = ReadDocumentOf<typeof aiSettings>;
