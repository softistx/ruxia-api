import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-10-personas-gallery/translations.en.json";
import fr from "./2026-12-10-personas-gallery/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-10-personas-gallery";

// The messages of the gallery codes (`personas.errors.gallery-full`,
// `gallery-item-not-found`), in French and English.
const seeds = () => translationSeeds({ fr, en });

const CAPTION_MAX = 140;

type OldItem = {
  id?: unknown;
  key?: unknown;
  caption?: unknown;
  description?: unknown;
  sensitive?: unknown;
};

// A gallery picture in its new shape: an id, the old description as a
// one-line caption of at most 140 characters, the flag kept. A picture that
// already has an id is returned as it is (the migration may run twice).
export function galleryItemOf(item: OldItem, newId: () => string) {
  const text =
    typeof item.caption === "string"
      ? item.caption
      : typeof item.description === "string"
        ? item.description
        : "";
  return {
    id: typeof item.id === "string" ? item.id : newId(),
    key: item.key,
    caption: text.replace(/\s+/g, " ").trim().slice(0, CAPTION_MAX),
    sensitive: item.sensitive === true,
  };
}

// Gives each stored gallery picture an id and a caption (the old description),
// in its current order, and drops `description`. A gallery already in the new
// shape is not touched, so a second run changes nothing.
export const personasGallery = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    await upsertTranslations({ db, session, migration: id }, seeds());
    const personas = db.collection("personas");
    const old = await personas
      .find(
        { gallery: { $elemMatch: { id: { $exists: false } } } },
        { ...options, projection: { gallery: 1 } },
      )
      .toArray();
    if (old.length === 0) return;
    await personas.bulkWrite(
      old.map((persona) => ({
        updateOne: {
          filter: { _id: persona._id },
          update: {
            $set: {
              gallery: (persona["gallery"] as OldItem[]).map((item) =>
                galleryItemOf(item, () => crypto.randomUUID()),
              ),
            },
          },
        },
      })),
      // Old-shape documents no longer pass the new validator.
      { ...options, bypassDocumentValidation: true },
    );
  },
  // Removes the texts `up` created; the reshaped galleries are data now.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
