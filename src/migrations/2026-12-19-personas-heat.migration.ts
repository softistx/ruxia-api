import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-19-personas-heat";

// Gives every persona stored before the field existed `heat: null` (the
// default, warm), which the collection's validator now requires: without it
// every save of an older persona failed validation. A persona that already has
// the field is not touched, so a second run changes nothing.
export const personasHeat = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await db
      .collection("personas")
      .updateMany(
        { heat: { $exists: false } },
        { $set: { heat: null } },
        { ...options, bypassDocumentValidation: true },
      );
  },
  // The backfilled null stays: it is the default.
  async down() {},
});
