import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2027-01-21-call-assistant-errors/translations.en.json";
import fr from "./2027-01-21-call-assistant-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-21-call-assistant-errors";

// The messages of the refusals of the assistant in a call (`calls.errors`),
// in French and English (the data is frozen JSON beside this file).
const seeds = () => translationSeeds({ fr, en });

export const callAssistantErrors = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // Removes what `up` created.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
