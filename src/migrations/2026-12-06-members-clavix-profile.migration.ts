import { defineMigration } from "@softistx/mongo/migrations";

export const id = "2026-12-06-members-clavix-profile";

// A member's name and photo are Clavix's, read live and kept in no collection.
// This unsets what the members still hold of them: `name`, `givenName`,
// `familyName` and `picture` (the copy the webhooks and the invitation kept) and
// `avatarKey` (a field no code ever wrote). It deletes no file: `picture` was a
// URL at Clavix and `avatarKey` never named an object of the bucket. A second
// run finds nothing to unset.
const FIELDS = ["name", "givenName", "familyName", "picture", "avatarKey"];

export const membersClavixProfile = defineMigration({
  id,
  async up({ db, session }) {
    await db.collection("members").updateMany(
      { $or: FIELDS.map((field) => ({ [field]: { $exists: true } })) },
      { $unset: Object.fromEntries(FIELDS.map((field) => [field, ""])) },
      // Old-shape documents need no validator pass to lose a field.
      {
        ...(session === undefined ? {} : { session }),
        bypassDocumentValidation: true,
      },
    );
  },
  // The copies are not restored: Clavix has the data, and the app reads it.
  async down() {},
});
