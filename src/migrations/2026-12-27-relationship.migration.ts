import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-27-relationship/translations.en.json";
import fr from "./2026-12-27-relationship/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-27-relationship";

// The message of `conversations.errors.relationship-off`, in French and English (the data is frozen JSON beside this file), and the fields the collections' validators now require: a persona without them starts at the first stage with a relationship that does not evolve (today's behaviour), a conversation without a relationship state reads its persona's start stage.
const seeds = () => translationSeeds({ fr, en });

export const relationship = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await db
      .collection("personas")
      .updateMany(
        { relationshipStart: { $exists: false } },
        { $set: { relationshipStart: "meeting" } },
        { ...options, bypassDocumentValidation: true },
      );
    await db
      .collection("personas")
      .updateMany(
        { relationshipEvolves: { $exists: false } },
        { $set: { relationshipEvolves: false } },
        { ...options, bypassDocumentValidation: true },
      );
    await db
      .collection("conversations")
      .updateMany(
        { relationship: { $exists: false } },
        { $set: { relationship: null } },
        { ...options, bypassDocumentValidation: true },
      );
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // The backfilled fields stay: they are the defaults. Removes the texts.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
