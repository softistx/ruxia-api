import { defineMigration } from "@softistx/mongo/migrations";
import oldEn from "./2026-12-06-cercles-errors/translations.en.json";
import oldFr from "./2026-12-06-cercles-errors/translations.fr.json";
import en from "./2027-01-07-communities-wording/translations.en.json";
import fr from "./2027-01-07-communities-wording/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-07-communities-wording";

// The product says « Communautés » (Communities) where it said « Cercles »:
// the messages of the social error codes are reworded in French and English
// (the data is frozen JSON beside this file). Codes and keys do not change.
const seeds = () => translationSeeds({ fr, en });

export const communitiesWording = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // Puts the previous wording back.
  async down({ db, session }) {
    await upsertTranslations(
      { db, session, migration: id },
      translationSeeds({ fr: oldFr, en: oldEn }),
    );
  },
});
