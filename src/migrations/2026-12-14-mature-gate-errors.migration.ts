import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-14-mature-gate-errors/translations.en.json";
import fr from "./2026-12-14-mature-gate-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-14-mature-gate-errors";

// The messages of the mature gate codes (`personas.errors.mature-play-mode`,
// `minor-content`, and `conversations.errors.model-play-mode`, `minor-content`).
// In French and English; the data is frozen JSON beside this file.
const seeds = () => translationSeeds({ fr, en });

export const matureGateErrors = defineMigration({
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
