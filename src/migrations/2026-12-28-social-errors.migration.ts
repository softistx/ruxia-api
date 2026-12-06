import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-28-social-errors/translations.en.json";
import fr from "./2026-12-28-social-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-28-social-errors";

// The messages of the `social` module's error codes and of
// `invitations.errors.quota-reached`, in French and English (the data is
// frozen JSON beside this file). The social collections' indexes are made by
// the sync (`bun run db:sync`), which every deployment runs.
const seeds = () => translationSeeds({ fr, en });

export const socialErrors = defineMigration({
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
