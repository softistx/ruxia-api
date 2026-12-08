import { defineMigration } from "@softistx/mongo/migrations";
import { retired as refocusRetired } from "./2027-01-02-refocus-delete.migration";
import en from "./2027-01-03-companions-restore/translations.en.json";
import fr from "./2027-01-03-companions-restore/translations.fr.json";
import {
  reviveTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2027-01-03-companions-restore";

// The error texts the refocus migration retired that the companions' return
// uses again: all of them but the generations module's, which stays removed.
// The refocus migration is not edited (it already ran on staging): this one
// brings the keys back, and the no-delete spec lets a revived key be a code.
export const revived = refocusRetired.filter(
  (key) => !key.startsWith("generations."),
);

const seeds = () => translationSeeds({ fr, en });

// Companions come back for the super admin alone (issue #174): their error
// texts are served again, and `auth.errors.not-found`, the refusal of anyone
// else, is added. This migration deletes nothing and restores no data: what
// the refocus migration deleted in an environment where it ran stays deleted.
export const companionsRestore = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    await upsertTranslations(ctx, seeds());
    await reviveTranslations(ctx, revived);
  },
  // Retires again what `up` brought back; the added text stays, as a key is
  // never deleted.
  async down({ db, session }) {
    const now = new Date();
    await db
      .collection<{ _id: string }>("translations")
      .updateMany(
        { _id: { $in: [...revived] } },
        { $set: { retiredAt: now, retiredBy: id, updatedAt: now } },
        session === undefined ? {} : { session },
      );
  },
});
