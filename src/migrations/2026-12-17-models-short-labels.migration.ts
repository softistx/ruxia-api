import { defineMigration } from "@softistx/mongo/migrations";
import { defaultLabel } from "../modules/models/models.utils";

export const id = "2026-12-17-models-short-labels";

// The labels the catalogue gave before house names: the Claude seeds'.
const SEEDED = new Set([
  "Claude Opus 5.5",
  "Claude Sonnet 5.5",
  "Claude Haiku 5.5",
]);

// Gives every model whose label is still a generated default (the raw tag an
// Ollama probe wrote, or a Claude seed's name) its house name, or else its
// short label. A model an admin renamed is never touched, and the update only
// matches the label it read, so a second run changes nothing.
export const modelsShortLabels = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const models = db.collection("models");
    const found = await models
      .find({}, options)
      .project({ providerModel: 1, label: 1 })
      .toArray();
    for (const model of found) {
      const { providerModel, label: current } = model as {
        providerModel?: string;
        label?: string;
      };
      if (providerModel === undefined || current === undefined) continue;
      if (current !== providerModel && !SEEDED.has(current)) continue;
      const label = defaultLabel(providerModel);
      if (label === current) continue;
      await models.updateOne(
        { _id: model["_id"], label: current },
        { $set: { label } },
        options,
      );
    }
  },
  // The earlier labels are not kept: an admin may have renamed since.
  async down() {},
});
