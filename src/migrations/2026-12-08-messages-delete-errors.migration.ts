import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-08-messages-delete-errors/translations.en.json";
import fr from "./2026-12-08-messages-delete-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-08-messages-delete-errors";

// The messages of the message-deletion codes (`conversations.errors.message-restore-expired`, `parent-deleted`). In French and English; the data is frozen JSON beside this file. A message written before `deletedAt` existed reads as live (a null filter matches it), so no backfill is needed.
const seeds = () => translationSeeds({ fr, en });

export const messagesDeleteErrors = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // Removes the texts `up` created.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
