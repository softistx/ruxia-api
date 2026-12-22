import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2027-01-19-call-share-errors/translations.en.json";
import fr from "./2027-01-19-call-share-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-19-call-share-errors";

// The message of the refused screen share (`calls.errors.share-taken`), in
// French and English (the data is frozen JSON beside this file).
const seeds = () => translationSeeds({ fr, en });

export const callShareErrors = defineMigration({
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
