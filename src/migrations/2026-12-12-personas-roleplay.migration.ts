import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-12-personas-roleplay";

// Gives every persona stored before the field existed `roleplay: false`, which
// the collection's validator now requires. A persona that already has the
// field is not touched, so a second run changes nothing.
export const personasRoleplay = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await db
      .collection("personas")
      .updateMany(
        { roleplay: { $exists: false } },
        { $set: { roleplay: false } },
        { ...options, bypassDocumentValidation: true },
      );
  },
  // The backfilled false stays: it is the default, and a persona that already
  // had the field is indistinguishable.
  async down() {},
});
