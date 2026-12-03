import { defineMigration } from "@softistx/mongo/migrations";
import before from "./2026-11-30-memory-errors/translations.en.json";
import en from "./2026-12-15-memory-full-message/translations.en.json";
import fr from "./2026-12-15-memory-full-message/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-15-memory-full-message";

// The cap of 200 now covers facts and moments together, so the English message
// of `memory.errors.full` says "entries" instead of "facts". The data is frozen
// JSON beside this file; the 2026-11-30 migration stays as it was.
const seeds = () => translationSeeds({ fr, en });

export const memoryFullMessage = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // Puts the English text the 2026-11-30 migration wrote back.
  async down({ db, session }) {
    await upsertTranslations(
      { db, session, migration: id },
      translationSeeds({
        fr,
        en: { "memory.errors.full": before["memory.errors.full"] },
      }),
    );
  },
});
