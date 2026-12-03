import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-13-conversations-companion";

// Gives every conversation stored before the field existed `companion: null`
// (a thread of an assistant, or a deleted one), which the collection's
// validator now requires. Then, for each companion persona, the member's most
// recent live thread becomes the active one (`companion: "active"`) and the
// older live ones `"retired"`: stored, never deleted, but unlisted. A
// deleted thread keeps `companion: null`, so it stays in the trash. A second run
// changes nothing.
export const conversationsCompanion = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const conversations = db.collection("conversations");
    await conversations.updateMany(
      { companion: { $exists: false } },
      { $set: { companion: null } },
      { ...options, bypassDocumentValidation: true },
    );
    const companions = await db
      .collection("personas")
      .find({ type: "companion" }, { projection: { _id: 1 }, ...options })
      .toArray();
    for (const persona of companions) {
      const latest = await conversations
        .aggregate<{ id: unknown }>(
          [
            { $match: { personaId: persona._id, deletedAt: null } },
            { $sort: { lastMessageAt: -1, _id: -1 } },
            { $group: { _id: "$ownerId", id: { $first: "$_id" } } },
          ],
          options,
        )
        .toArray();
      const ids = latest.map((found) => found.id);
      const live = { personaId: persona._id, deletedAt: null };
      await conversations.updateMany(
        { ...live, _id: { $nin: ids as never[] } },
        { $set: { companion: "retired" } },
        { ...options, bypassDocumentValidation: true },
      );
      await conversations.updateMany(
        { ...live, _id: { $in: ids as never[] } },
        { $set: { companion: "active" } },
        { ...options, bypassDocumentValidation: true },
      );
    }
  },
  // The field stays: it is data the model reads, and a thread that had it
  // before is indistinguishable.
  async down() {},
});
