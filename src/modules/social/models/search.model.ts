import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";
import { directMessageKinds } from "./direct-messages.model";

// The search index of the messages that may be searched (never an ephemeral
// one): `_id` is the message's id, `terms` its words as keyed hashes
// separated by spaces (the `$text` index reads them with no language, so no
// stemming), never the text. Dropped with the message, or when it is deleted.
export const messageSearch = defineCollection({
  name: "messageSearch",
  schema: z.object({
    _id: id(),
    conversationId: z.string().min(1).max(80),
    senderId: accountId,
    kind: z.enum(directMessageKinds),
    terms: z.string().max(8000),
    sentAt: z.date(),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { terms: "text" },
      name: "message_search_terms",
      default_language: "none",
      language_override: "no-language",
    },
    { key: { conversationId: 1, sentAt: -1 }, name: "message_search_conv" },
  ],
});

export type MessageSearchDocument = ReadDocumentOf<typeof messageSearch>;
