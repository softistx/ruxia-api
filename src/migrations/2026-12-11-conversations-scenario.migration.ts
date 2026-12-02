import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-11-conversations-scenario";

// Gives every conversation stored before the field existed `scenario: null`
// (use the persona's), which the collection's validator now requires. A
// conversation that already has the field is not touched, so a second run
// changes nothing.
export const conversationsScenario = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await db
      .collection("conversations")
      .updateMany(
        { scenario: { $exists: false } },
        { $set: { scenario: null } },
        { ...options, bypassDocumentValidation: true },
      );
  },
  // The backfilled null stays: it is the value "use the persona's", and a
  // conversation that already had the field is indistinguishable.
  async down() {},
});
