import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2027-01-03-skills-errors/translations.en.json";
import fr from "./2027-01-03-skills-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-03-skills-errors";

// The messages of the skills' error codes (`skills.errors.*` and
// `personas.errors.too-many-skills`), in French and English (the data is
// frozen JSON beside this file). The `skills` collection's indexes are made by
// the sync (`bun run db:sync`).
const seeds = () => translationSeeds({ fr, en });

export const skillsErrors = defineMigration({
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
