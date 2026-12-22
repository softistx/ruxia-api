import { defineMigration } from "@softistx/mongo/migrations";
import { defaultLabel } from "../modules/models/models.utils";

export const id = "2027-01-17-models-claude-5-6";

interface Upgrade {
  // The new model's public id, sent as is to Anthropic.
  id: string;
  // The model it replaces as a default; it stays in the catalogue, so the
  // conversations already on it keep working.
  from: string;
  // Stored on the document: @softistx/ai-anthropic has no price for it yet.
  prices: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    webSearch: number;
  };
}

// USD per million tokens, the same as the 5.5 generation; cache writes at
// 1.25 times the input, a web search at 0.01.
export const UPGRADES: readonly Upgrade[] = [
  {
    id: "claude-opus-5-6",
    from: "claude-opus-5-5",
    prices: {
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
      webSearch: 0.01,
    },
  },
  {
    id: "claude-sonnet-5-6",
    from: "claude-sonnet-5-5",
    prices: {
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
      webSearch: 0.01,
    },
  },
];

// The label an older model takes once its successor wears the house name:
// "Ruxia" becomes "Ruxia 5.5".
const olderLabel = (house: string, from: string) =>
  `${house} ${from.replace(/^.*-(\d+)-(\d+)$/, "$1.$2")}`;

// Adds Claude Opus 5.6 and Sonnet 5.6 beside their 5.5 counterparts, with the
// counterpart's settings (enabled or not, usage, samplers, note), and moves
// every default that named a 5.5 model to its 5.6 successor: the team's
// default and each persona's default. The persona generator is left as it
// is: Sonnet and Opus 5.6 refuse the forced tool choice of a structured
// output for now, so a generator there would fail. The 5.5 models
// stay as they are, selectable, and a conversation keeps the model it has.
// A 5.5 model still wearing its house name is renamed "<house> 5.5" so the
// picker never shows two "Ruxia"; a label an admin chose is never touched.
export const modelsClaude56 = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const now = new Date();
    const models = db.collection<Record<string, unknown> & { _id: string }>(
      "models",
    );
    for (const upgrade of UPGRADES) {
      const older = await models.findOne({ _id: upgrade.from }, options);
      const house = defaultLabel(upgrade.id);
      const inherited = Object.fromEntries(
        ["enabled", "usage", "samplers", "promptNote", "unfiltered"]
          .filter((key) => older?.[key] !== undefined)
          .map((key) => [key, older?.[key]]),
      );
      await models.updateOne(
        { _id: upgrade.id },
        {
          $setOnInsert: {
            provider: "anthropic",
            providerModel: upgrade.id,
            capabilities: ["tools", "vision", "thinking", "webSearch"],
            contextWindow: 200000,
            enabled: true,
            ...inherited,
            label: house,
            prices: upgrade.prices,
            createdAt: now,
            updatedAt: now,
            version: 0,
          },
        },
        { ...options, upsert: true },
      );
      await db
        .collection<{ _id: string; label: string; version: number }>("models")
        .updateOne(
          { _id: upgrade.from, label: house },
          {
            $set: { label: olderLabel(house, upgrade.from), updatedAt: now },
            $inc: { version: 1 },
          },
          options,
        );
      await db
        .collection("adminSettings")
        .updateMany(
          { defaultModelId: upgrade.from },
          { $set: { defaultModelId: upgrade.id, updatedAt: now } },
          options,
        );
      await db.collection("personas").updateMany(
        { defaultModelId: upgrade.from },
        {
          $set: { defaultModelId: upgrade.id, updatedAt: now },
          $inc: { version: 1 },
        },
        options,
      );
    }
  },
  // The new models may be in use by then, and the defaults may have been
  // chosen again since: nothing is undone.
  async down() {},
});
