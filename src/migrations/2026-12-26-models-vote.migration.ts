import { defineMigration } from "@softistx/mongo/migrations";
import {
  OLLAMA_CONTEXT_WINDOW,
  ollamaId,
} from "../modules/models/models.utils";

export const id = "2026-12-26-models-vote";

interface Setting {
  // The public id of the model.
  id: string;
  label: string;
  enabled?: boolean;
  unfiltered?: boolean;
  promptNote?: string;
  // Inserted when the catalogue has no such document yet (the API inserts the
  // installed Ollama models on listing); Claude models are seeded already.
  upsert: boolean;
}

// The result of the blind vote: the two winners are the house's free models
// ("Ruxia Libre" sorts before "Ruxia Libre+", so it is the companion default),
// the other candidates are switched off, and Claude is never unfiltered.
export const SETTINGS: readonly Setting[] = [
  {
    id: ollamaId("hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q6_K"),
    label: "Ruxia Libre",
    enabled: true,
    unfiltered: true,
    promptNote:
      "Open most replies with speech, not with an action. At most one short *action* per reply; often none.",
    upsert: true,
  },
  {
    id: ollamaId(
      "hf.co/llmfan46/gemma-4-31B-it-uncensored-heretic-v2-GGUF:Q4_K_M",
    ),
    label: "Ruxia Libre+",
    enabled: true,
    unfiltered: true,
    promptNote:
      "Close every ((thought)) cleanly, with no space before the closing parentheses.",
    upsert: true,
  },
  {
    id: ollamaId("qwen3.8:27b"),
    label: "Qwen 3.8 27B",
    enabled: false,
    upsert: true,
  },
  {
    id: ollamaId(
      "hf.co/mradermacher/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-llamacppfixed-GGUF:Q4_K_M",
    ),
    label: "Huihui Mistral Small 24B",
    enabled: false,
    upsert: true,
  },
  {
    id: ollamaId("hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q4_K_M"),
    label: "Cydonia 24B v4.3 Q4",
    enabled: false,
    upsert: true,
  },
  { id: "claude-haiku-5-5", label: "", unfiltered: false, upsert: false },
];

// Applies the vote to the models catalogue. A missing Ollama document is
// inserted the way the listing would (same shape as `discoveredModel`, no
// capability known yet); an existing one only gets the fields set here, so the
// samplers and the capabilities the probe wrote stay. Running it twice changes
// nothing.
export const modelsVote = defineMigration({
  id,
  async up({ db, session }) {
    const options = session === undefined ? {} : { session };
    const models = db.collection<{ _id: string }>("models");
    const now = new Date();
    for (const setting of SETTINGS) {
      const $set: Record<string, unknown> = { updatedAt: now };
      if (setting.label !== "") $set["label"] = setting.label;
      if (setting.enabled !== undefined) $set["enabled"] = setting.enabled;
      if (setting.unfiltered !== undefined)
        $set["unfiltered"] = setting.unfiltered;
      if (setting.promptNote !== undefined)
        $set["promptNote"] = setting.promptNote;
      const providerModel = setting.id.slice("ollama:".length);
      await models.updateOne(
        { _id: setting.id },
        setting.upsert
          ? {
              $set,
              $setOnInsert: {
                provider: "ollama",
                providerModel,
                capabilities: [],
                contextWindow: OLLAMA_CONTEXT_WINDOW,
                prices: null,
                createdAt: now,
                version: 0,
              },
            }
          : { $set },
        { ...options, upsert: setting.upsert },
      );
    }
  },
  // The earlier values are not kept: an admin may have changed them since.
  async down() {},
});
