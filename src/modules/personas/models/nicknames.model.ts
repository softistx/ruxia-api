import {
  defineCollection,
  id,
  objectId,
  type ReadDocumentOf,
} from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "../../../shared/actors";

// What one member calls themselves for one persona: the `{{user}}` macro of
// that persona's texts. One row per (member, persona), so a shared persona
// gives each member their own. Kept when the persona is soft-deleted, so its
// conversations keep the name.
export const personaNicknames = defineCollection({
  name: "personaNicknames",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    personaId: objectId(),
    nickname: z.string().trim().min(1).max(60),
  }),
  timestamps: true,
  indexes: [
    {
      key: { ownerId: 1, personaId: 1 },
      unique: true,
      name: "persona_nicknames_one",
    },
    { key: { personaId: 1 }, name: "persona_nicknames_persona" },
  ],
});

export type PersonaNicknameDocument = ReadDocumentOf<typeof personaNicknames>;
