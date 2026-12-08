import { defineMigration } from "@softistx/mongo/migrations";
import type { ClientSession, Db, Document } from "mongodb";
import { retireTranslations } from "./kit";

export const id = "2027-01-02-refocus-delete";

// The error texts of the removed codes: retired (still readable, no longer
// served), never deleted.
export const retired = [
  "conversations.errors.companion-thread",
  "conversations.errors.model-play-mode",
  "conversations.errors.not-a-companion",
  "conversations.errors.relationship-off",
  "conversations.errors.too-many-resets",
  "generations.errors.invalid-cursor",
  "generations.errors.mature-into-plain-persona",
  "generations.errors.not-found",
  "generations.errors.template-not-found",
  "generations.errors.templates-full",
  "generations.errors.version-not-found",
  "generations.errors.versions-full",
  "models.errors.unfiltered-claude",
  "personas.errors.adult-not-confirmed",
  "personas.errors.assistant-no-age",
  "personas.errors.assistant-no-relationship",
  "personas.errors.assistant-not-adult",
  "personas.errors.gallery-full",
  "personas.errors.gallery-item-not-found",
  "personas.errors.mature-age-required",
  "personas.errors.mature-model-filtered",
  "personas.errors.mature-not-allowed",
  "personas.errors.mature-play-mode",
  "personas.errors.model-usage-mismatch",
  "social.errors.adults-only",
] as const;

// The product refocus (issue #168, owner decision 2026-12-08, staging only):
// companions, the 18+ layer and the generations module are removed for good,
// and so is their data. This migration DELETES, it does not archive:
// - the COMPANION personas, with their conversations, messages, attachments,
//   exports, proposed actions, memory items, nicknames and group memories, and
//   their place as a guest in groups and Cercle channels;
// - the 18+ groups and Cercles (`adultsOnly`), with their channels, messages,
//   search rows, polls, votes and memberships (the documents carry them);
// - the `audio` attachments (the companion voice message);
// - the `generations` and `generationTemplates` collections (dropped).
// It also unsets `mature` on the remaining personas and the legacy `unfiltered` and `usage` on every model. The avatar claims
// (`personaAvatars`) stay: the daily sweep removes the claim and the file of
// a key no persona carries any more. Nothing can be restored (see `down`).
const strings = (rows: readonly { _id: unknown }[]) =>
  rows.map((row) => String(row._id));

async function idsOf(
  db: Db,
  name: string,
  filter: Document,
  options: { session?: ClientSession },
) {
  return db
    .collection<{ _id: unknown }>(name)
    .find(filter, { ...options, projection: { _id: 1 } })
    .toArray();
}

export const refocusDelete = defineMigration({
  id,
  // A collection cannot be dropped inside a transaction; every step is
  // idempotent, so a failed run starts over safely.
  transaction: false,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const companions = await idsOf(
      db,
      "personas",
      { type: "companion" },
      options,
    );
    const personaIds = companions.map((row) => row._id);
    const personaKeys = strings(companions);
    const conversations = await idsOf(
      db,
      "conversations",
      { personaId: { $in: personaIds } },
      options,
    );
    const conversationIds = conversations.map((row) => row._id);

    const adultGroups = await idsOf(
      db,
      "groups",
      { adultsOnly: true },
      options,
    );
    const adultCercles = await idsOf(
      db,
      "cercles",
      { adultsOnly: true },
      options,
    );
    const channels = await idsOf(
      db,
      "cercleChannels",
      { cercleId: { $in: strings(adultCercles) } },
      options,
    );
    const spaces = [...strings(adultGroups), ...strings(channels)];
    const polls = await idsOf(
      db,
      "polls",
      { conversationId: { $in: spaces } },
      options,
    );

    const del = (name: string, filter: Document) =>
      db.collection(name).deleteMany(filter, options);

    await del("messages", { conversationId: { $in: conversationIds } });
    await del("attachments", {
      $or: [{ conversationId: { $in: conversationIds } }, { kind: "audio" }],
    });
    await del("conversationExports", {
      conversationId: { $in: conversationIds },
    });
    await del("proposedActions", { conversationId: { $in: conversationIds } });
    await del("conversations", { _id: { $in: conversationIds } });
    await del("memoryItems", { personaId: { $in: personaIds } });
    await del("personaNicknames", { personaId: { $in: personaIds } });
    await del("groupMemories", { personaId: { $in: personaKeys } });
    await db
      .collection("groups")
      .updateMany(
        {},
        { $pull: { personas: { personaId: { $in: personaKeys } } } as never },
        options,
      );
    await db
      .collection("cercleChannels")
      .updateMany(
        {},
        { $pull: { personas: { personaId: { $in: personaKeys } } } as never },
        options,
      );
    await del("personas", { _id: { $in: personaIds } });

    await del("directMessages", { conversationId: { $in: spaces } });
    await del("messageSearch", { conversationId: { $in: spaces } });
    await del("pollVotes", { pollId: { $in: strings(polls) } });
    await del("polls", { conversationId: { $in: spaces } });
    await del("groupMemories", { groupId: { $in: spaces } });
    await del("cercleChannels", { _id: { $in: channels.map((c) => c._id) } });
    await del("groups", { _id: { $in: adultGroups.map((g) => g._id) } });
    await del("cercles", { _id: { $in: adultCercles.map((c) => c._id) } });

    await db
      .collection("personas")
      .updateMany(
        { mature: { $exists: true } },
        { $unset: { mature: "" } },
        { ...options, bypassDocumentValidation: true },
      );

    await db
      .collection("models")
      .updateMany(
        {},
        { $unset: { unfiltered: "", usage: "" } },
        { ...options, bypassDocumentValidation: true },
      );

    await retireTranslations({ db, session, migration: id }, retired);

    for (const name of ["generations", "generationTemplates"]) {
      const found = await db
        .listCollections({ name }, { nameOnly: true })
        .toArray();
      if (found.length > 0) await db.collection(name).drop(options);
    }
  },
  // The deleted data cannot be rebuilt: staging only, with the owner's
  // approval of 2026-12-08. Nothing to restore.
  async down() {},
});
