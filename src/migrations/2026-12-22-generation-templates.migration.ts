import { defineMigration } from "@softistx/mongo/migrations";
import { ObjectId } from "mongodb";
import templates from "./2026-12-22-generation-templates/templates.json";

export const id = "2026-12-22-generation-templates";

// The templates the studio provides (a profile-photo prompt, a bio, a
// scenario, a greeting, a short story), in French and English. Each is found by
// its slug: a replay leaves the ones already there exactly as they are.
export const generationTemplates = defineMigration({
  id,
  async up({ db, session }) {
    const now = new Date();
    await db.collection("generationTemplates").bulkWrite(
      templates.map((template) => ({
        updateOne: {
          filter: { slug: template.slug },
          update: {
            $setOnInsert: {
              _id: new ObjectId(),
              ownerId: null,
              ...template,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
              createdBy: null,
              updatedBy: null,
              deletedBy: null,
            },
          },
          upsert: true,
        },
      })),
      session === undefined ? {} : { session },
    );
  },
  // Removes what `up` created.
  async down({ db, session }) {
    await db
      .collection("generationTemplates")
      .deleteMany(
        { ownerId: null, slug: { $in: templates.map((t) => t.slug) } },
        session === undefined ? {} : { session },
      );
  },
});
