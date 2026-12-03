import { defineMigration } from "@softistx/mongo/migrations";
import { shortLabel } from "../modules/models/models.utils";

export const id = "2026-12-17-models-short-labels";

// Relabels the Ollama models whose label is still the raw tag the probe gave
// them, with the short label. A model whose label differs (an admin renamed
// it) is never touched, and the update only matches a label that still equals
// the tag, so a second run changes nothing.
export const modelsShortLabels = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const models = db.collection("models");
    const found = await models
      .find({ provider: "ollama" }, options)
      .project({ providerModel: 1, label: 1 })
      .toArray();
    for (const model of found) {
      const { providerModel, label: current } = model as {
        providerModel?: string;
        label?: string;
      };
      if (providerModel === undefined || current !== providerModel) continue;
      const label = shortLabel(providerModel);
      if (label === current) continue;
      await models.updateOne(
        { _id: model["_id"], label: providerModel },
        { $set: { label } },
        options,
      );
    }
  },
  // The raw tag is not kept anywhere but `providerModel`, which is the label
  // the probe gave: restoring it would also undo nothing an admin chose.
  async down() {},
});
