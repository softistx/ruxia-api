import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2027-01-10-integration-messages-errors/translations.en.json";
import fr from "./2027-01-10-integration-messages-errors/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2027-01-10-integration-messages-errors";

// The messages of the integration error codes (`integration.errors.conversation-closed` and the
// like, of the conversations), in French and English (the data is frozen JSON beside this
// file). The collections' indexes are made by the sync (`bun run db:sync`).
const seeds = () => translationSeeds({ fr, en });

export const integrationMessagesErrors = defineMigration({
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
