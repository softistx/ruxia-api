import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-23-conversations-deleted-personas";

// Deleting a persona now deletes its conversations too (soft delete, with the
// purge delay to restore). This takes the conversations held with a persona
// that was deleted before the rule: each gets the persona's deletion date.
// A conversation already deleted is not touched, so a second run changes
// nothing.
export const conversationsDeletedPersonas = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const gone = await db
      .collection("personas")
      .find({ deletedAt: { $type: "date" } }, { ...options })
      .project<{ _id: unknown; deletedAt: Date }>({ deletedAt: 1 })
      .toArray();
    for (const persona of gone) {
      await db
        .collection("conversations")
        .updateMany(
          { personaId: persona._id as never, deletedAt: null },
          { $set: { deletedAt: persona.deletedAt } },
          options,
        );
    }
  },
  // A deleted conversation cannot be told from one the member deleted.
  async down() {},
});
