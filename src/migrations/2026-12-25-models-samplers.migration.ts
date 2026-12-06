import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-25-models-samplers/translations.en.json";
import fr from "./2026-12-25-models-samplers/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-25-models-samplers";

// The messages of the models sampler codes (`models.errors.sampler-out-of-range`, `models.errors.samplers-ollama-only`, `models.errors.unfiltered-claude`, `models.errors.prompt-note-too-long`). In French and English; the data is frozen JSON beside this file.
const seeds = () => translationSeeds({ fr, en });

export const modelsSamplers = defineMigration({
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
