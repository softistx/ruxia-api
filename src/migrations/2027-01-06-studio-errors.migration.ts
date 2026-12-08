import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2027-01-06-studio-errors/translations.en.json";
import fr from "./2027-01-06-studio-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-06-studio-errors";

// The messages of the studio drafts' error codes (`studio.errors.*`),
// in French and English (the data is frozen JSON beside this file). The
// `studioDrafts` collection's indexes are made by the sync
// (`bun run db:sync`).
const seeds = () => translationSeeds({ fr, en });

export const studioErrors = defineMigration({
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
