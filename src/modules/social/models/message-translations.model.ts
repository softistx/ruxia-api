import { defineCollection, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";

// The only AI output kept: the translation of a message into a language,
// sealed at rest like the message itself (`directSealer`, the row's `_id` as
// context). `_id` is `<messageId>:<language>`; `sourceAt` is the message's
// last edit (or its creation), so an edited message is translated again.
export const messageTranslations = defineCollection({
  name: "messageTranslations",
  schema: z.object({
    _id: z.string().max(120),
    messageId: z.string().max(40),
    language: z.string().max(12),
    text: z.string(),
    sourceAt: z.date(),
  }),
  timestamps: true,
  indexes: [{ key: { messageId: 1 }, name: "message_translations_message" }],
});

export type MessageTranslationDocument = ReadDocumentOf<
  typeof messageTranslations
>;
