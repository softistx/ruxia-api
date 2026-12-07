import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-06-voice-sessions-errors/translations.en.json";
import fr from "./2026-12-06-voice-sessions-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-06-voice-sessions-errors";

// The message of the live voice sessions' limit (`voice.errors.too-many-sessions`), in French and English (the data is frozen JSON beside this file).
const seeds = () => translationSeeds({ fr, en });

export const voiceSessionsErrors = defineMigration({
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
