import {
  defineCollection,
  id,
  objectId,
  type ReadDocumentOf,
} from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../shared/actors";
import { artifactKinds } from "./artifacts.rules";

// One version of an artifact: `number` counts from 1, `messageId` is the
// assistant message whose run wrote it. Versions are only ever appended.
export const artifactVersion = z.object({
  number: z.number().int().min(1),
  content: z.string().min(1),
  messageId: objectId(),
  createdAt: z.date(),
});
export type ArtifactVersion = z.infer<typeof artifactVersion>;

// A document a model made in a conversation (docs/spec.md, section 4.11):
// owned by the member (`ownerId`), made by the run of `messageId`, with every
// version kept in `versions` (`latest` is the number of the last one, the guard
// of a concurrent update). It is stored and served as text, never executed by
// the API. A conversation purge deletes its artifacts.
export const artifacts = defineCollection({
  name: "artifacts",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    conversationId: objectId(),
    messageId: objectId(),
    kind: z.enum(artifactKinds),
    title: z.string().min(1).max(120),
    language: z.string().max(40).nullable().default(null),
    latest: z.number().int().min(1),
    versions: z.array(artifactVersion).min(1),
  }),
  timestamps: true,
  actors,
  indexes: [
    {
      key: { ownerId: 1, conversationId: 1, createdAt: 1, _id: 1 },
      name: "artifacts_owner_conversation",
    },
    { key: { conversationId: 1 }, name: "artifacts_conversation" },
  ],
});

export type ArtifactDocument = ReadDocumentOf<typeof artifacts>;
