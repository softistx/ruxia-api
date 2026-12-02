import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-07-personas-mature-errors/translations.en.json";
import fr from "./2026-12-07-personas-mature-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-07-personas-mature-errors";

// The messages of the mature-persona codes (`personas.errors.mature-age-required`, `mature-not-allowed`, `adult-not-confirmed`, `mature-model-filtered`). In French and English; the data is frozen JSON beside this file.
const seeds = () => translationSeeds({ fr, en });

// What a persona or a member written before the fields existed gets (the
// collections' defaults); only the documents lacking them are touched.
const personaDefaults = {
  type: "assistant",
  mature: false,
  age: null,
  pronouns: null,
  role: null,
  traits: [],
  interests: [],
  story: null,
  speakingStyle: null,
  greeting: null,
  coverKey: null,
  chatBackgroundKey: null,
  gallery: [],
};

export const personasMatureErrors = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
    const options = session === undefined ? {} : { session };
    await db
      .collection("personas")
      .updateMany(
        { type: { $exists: false } },
        { $set: personaDefaults },
        options,
      );
    await db
      .collection("members")
      .updateMany(
        { adultConfirmedAt: { $exists: false } },
        { $set: { adultConfirmedAt: null } },
        options,
      );
  },
  // Removes the texts `up` created; the backfilled fields are data now and stay.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
