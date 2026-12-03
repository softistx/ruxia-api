import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-15-memory-kind";

// Gives every memory item stored before the journal existed `kind: "fact"`,
// which the collection's validator now requires. An item that already has a
// kind is not touched, so a second run changes nothing.
export const memoryKind = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await db
      .collection("memoryItems")
      .updateMany(
        { kind: { $exists: false } },
        { $set: { kind: "fact" } },
        { ...options, bypassDocumentValidation: true },
      );
  },
  // The backfilled fact stays: it is the default, and an item that already
  // had a kind is indistinguishable.
  async down() {},
});
