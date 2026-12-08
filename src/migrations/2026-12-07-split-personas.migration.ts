import { clavixEnv } from "@softistx/alxia-clavix/env";
import { defineMigration } from "@softistx/mongo/migrations";
import { ObjectId } from "mongodb";
import en from "./2026-12-07-split-personas/translations.en.json";
import fr from "./2026-12-07-split-personas/translations.fr.json";
import { translationSeeds, upsertTranslations } from "./kit";

export const id = "2026-12-07-split-personas";

// The messages of the assistant rules and of the model usage mismatch, in French and English (the data is frozen JSON beside this file), and the move of the assistants that were not assistants: an ASSISTANT that is adult, has an age or has an evolving relationship becomes a COMPANION (its fields stay as they are, nothing is deleted), and its owner gets one in-app notice (`persona-moved`) naming it. The models' `usage` needs no backfill: an absent one reads `both`.
const seeds = () => translationSeeds({ fr, en });

// What the notice store keys its recipients under: the identity issuer. Absent
// where Clavix is not configured (a spec, a bare database): the personas still
// move, only the notices are skipped.
const issuerOf = (): string | null => {
  try {
    return clavixEnv({ resource: true }).issuer;
  } catch {
    return null;
  }
};

const misplaced = {
  type: "assistant",
  $or: [
    { mature: true },
    { age: { $nin: [null] } },
    { relationshipEvolves: true },
  ],
};

export const splitPersonas = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const moved = await db
      .collection<{ _id: ObjectId; ownerId: string; name: string }>("personas")
      .find(misplaced, {
        ...options,
        projection: { ownerId: 1, name: 1, deletedAt: 1 },
      })
      .toArray();
    await db
      .collection("personas")
      .updateMany(
        misplaced,
        { $set: { type: "companion" } },
        { ...options, bypassDocumentValidation: true },
      );
    const iss = issuerOf();
    const live = moved.filter(
      (persona) => (persona as { deletedAt?: unknown }).deletedAt == null,
    );
    if (iss !== null && live.length > 0) {
      const now = new Date();
      await db.collection("notifyNotices").insertMany(
        live.map((persona) => ({
          _id: crypto.randomUUID() as never,
          iss,
          sub: String(persona.ownerId),
          type: "persona-moved",
          ref: String(persona._id),
          data: { personaName: persona.name },
          inApp: true,
          readAt: null,
          createdAt: now,
          seq: new ObjectId(),
        })),
        { ...options, bypassDocumentValidation: true },
      );
    }
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  // The personas stay companions and the notices stay (nothing of the data is
  // removed). Removes the texts.
  async down({ db, session }) {
    await db
      .collection<{ _id: string }>("translations")
      .deleteMany(
        { _id: { $in: seeds().map((s) => s.key) } },
        session === undefined ? {} : { session },
      );
  },
});
