import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-21-invitations-email-mismatch/translations.en.json";
import fr from "./2026-12-21-invitations-email-mismatch/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-21-invitations-email-mismatch";

// The message of `invitations.errors.email-mismatch`, in French and English.
const seeds = () => translationSeeds({ fr, en });

export const invitationsEmailMismatch = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
