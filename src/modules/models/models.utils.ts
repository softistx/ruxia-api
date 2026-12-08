import { ANTHROPIC_PRICES } from "@softistx/ai-anthropic";
import type { ModelPrice } from "@softistx/ai-core";
import type { OllamaModelInfo, OllamaStatus } from "@softistx/ai-ollama";
import type { Model } from "@/generated/graphql/resolvers";
import type {
  ModelCapability,
  ModelDocument,
  ModelProvider,
} from "./models.model";
import {
  SAMPLER_BOUNDS,
  SAMPLER_DEFAULTS,
  type SamplerField,
  samplersOf,
} from "./models.samplers.rules";
import { isUnfiltered } from "./models.unfiltered.rules";
import { type ModelUsage, usageOf } from "./models.usage.rules";

// A model Ollama says nothing about its context window for: a safe default
// that an admin cannot change yet (a migration or the document does).
export const OLLAMA_CONTEXT_WINDOW = 32_768;

// The public id of an installed Ollama model: `ollama:qwen3:14b`.
export const ollamaId = (name: string) => `ollama:${name}`;

const capabilityNames = {
  tools: "TOOLS",
  vision: "VISION",
  thinking: "THINKING",
  webSearch: "WEB_SEARCH",
} as const satisfies Record<ModelCapability, string>;

const ollamaCapabilities: readonly ModelCapability[] = [
  "tools",
  "vision",
  "thinking",
];

// Ollama's capabilities (`/api/show`) as the catalogue's: only the three it
// can report, in the catalogue's order, whatever else it lists (`completion`).
export function capabilitiesOf(
  reported: readonly string[] | undefined,
): ModelCapability[] {
  return ollamaCapabilities.filter((name) => reported?.includes(name));
}

export const LABEL_MAX = 40;

// Words of a Hugging Face tag that say how a file was built, not what it is.
const LABEL_NOISE = /^(gguf|llamacppfixed|instruct|\d{4})$/i;
// A quantisation tag after the colon (`Q4_K_M`, `q8_0`, `IQ3_XS`, `fp16`).
const QUANT_TAG = /^(i?q\d\w*|b?f(p)?(16|32))$/i;

// The label an installed Ollama tag gets by default: a leading
// `hf.co/<owner>/` and the build noise (`-GGUF`, `-llamacppfixed`, `Instruct`,
// a four-digit build such as `2506`) are dropped, a quantisation tag after
// the colon too (a size such as `:27b` stays), dashes and underscores become
// spaces, and the result is cut at 40 characters on a word boundary.
// `hf.co/o/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-GGUF:Q4_K_M`
// is `Huihui Mistral Small 3.2 24B abliterated`; `qwen3.8:27b` is `qwen3.8 27b`.
export function shortLabel(tag: string): string {
  const bare = tag.replace(/^hf\.co\/[^/]+\//i, "");
  const colon = bare.lastIndexOf(":");
  const name = colon < 0 ? bare : bare.slice(0, colon);
  const size = colon < 0 ? "" : bare.slice(colon + 1);
  const words = [
    ...name.split(/[-_]+/).filter((word) => !LABEL_NOISE.test(word)),
    ...(size === "" || QUANT_TAG.test(size) ? [] : [size]),
  ];
  const text = words.join(" ").trim();
  if (text === "") return tag.slice(0, LABEL_MAX);
  if (text.length <= LABEL_MAX) return text;
  const cut = text.slice(0, LABEL_MAX + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut.slice(0, LABEL_MAX)).trim();
}

// Words of a tag that are build or tuning noise in a real name.
const NAME_NOISE =
  /^(gguf|llamacppfixed|instruct|it|uncensored|heretic|abliterated|huihui|\d{4}|v\d+(\.\d+)*)$/i;
const SIZE_WORD = /^\d+(\.\d+)?[bm]$/i;
const SNAPSHOT_SUFFIX = /-\d{8}$/;

const capitalised = (word: string) =>
  SIZE_WORD.test(word)
    ? word.toUpperCase()
    : word.charAt(0).toUpperCase() + word.slice(1);

// The simplified real name of a model, shown beside its label (never the
// technical id): `Cydonia 24B`, `Gemma 4 31B`, `Qwen 3.8 27B`,
// `Claude Sonnet 5.5`. The owner prefix, the quantisation and the build noise
// (GGUF, Instruct, it, uncensored, heretic, abliterated, versions, builds)
// are dropped and a size is upper-case. A tag it cannot read falls back to
// its capitalised short label.
export function realName(
  provider: ModelProvider,
  providerModel: string,
): string {
  if (provider === "anthropic") {
    const parts = providerModel.replace(SNAPSHOT_SUFFIX, "").split("-");
    const words: string[] = [];
    for (const part of parts) {
      const last = words.length - 1;
      if (
        /^\d{1,2}$/.test(part) &&
        last >= 0 &&
        /^\d{1,2}(\.\d+)*$/.test(words[last] ?? "")
      )
        words[last] = `${words[last]}.${part}`;
      else words.push(capitalised(part));
    }
    return words.join(" ");
  }
  const bare = providerModel.replace(/^hf\.co\/[^/]+\//i, "");
  const colon = bare.lastIndexOf(":");
  const name = colon < 0 ? bare : bare.slice(0, colon);
  const tag = colon < 0 ? "" : bare.slice(colon + 1);
  const words = name
    .split(/[-_]+/)
    .filter((word) => word !== "" && !NAME_NOISE.test(word))
    .flatMap((word) => {
      const split = /^([a-z]+)(\d[\d.]*)$/i.exec(word);
      return split?.[1] && split[2] ? [split[1], split[2]] : [word];
    });
  if (SIZE_WORD.test(tag) && !words.some((word) => SIZE_WORD.test(word)))
    words.push(tag);
  const text = words.map(capitalised).join(" ");
  return text === "" ? capitalised(shortLabel(providerModel)) : text;
}

// The house names members see instead of the technical ones, by what the
// provider's tag says. The first match wins; `huihui` before `qwen`.
const HOUSE_NAMES: readonly (readonly [RegExp, string])[] = [
  [/opus/i, "Ruxia Pro"],
  [/sonnet/i, "Ruxia"],
  [/haiku/i, "Ruxia Rapide"],
  [/huihui|abliterated/i, "Ruxia Libre+"],
  [/qwen/i, "Ruxia Libre"],
];

// The label a model gets by default: its house name when the tag names a
// known family, else the short label of its tag.
export function defaultLabel(providerModel: string): string {
  const found = HOUSE_NAMES.find(([pattern]) => pattern.test(providerModel));
  return found ? found[1] : shortLabel(providerModel);
}

// The catalogue document of an installed model nobody listed yet: disabled,
// named by its default label, free.
export const discoveredModel = (info: OllamaModelInfo) => ({
  _id: ollamaId(info.name),
  provider: "ollama" as const,
  providerModel: info.name,
  label: defaultLabel(info.name),
  capabilities: capabilitiesOf(info.capabilities),
  contextWindow: OLLAMA_CONTEXT_WINDOW,
  enabled: false,
  prices: null,
});

// The installed models whose id is not in `known`, as documents to insert.
export function undiscovered(
  installed: readonly OllamaModelInfo[],
  known: ReadonlySet<string>,
) {
  return installed
    .filter((info) => !known.has(ollamaId(info.name)))
    .map(discoveredModel);
}

// Claude is always available (Anthropic's own outage is a run's error, not
// ours to probe). An Ollama model is available while the last probe reached
// the server and the server lists it; no probe on record means unavailable.
export function isAvailable(
  model: Pick<ModelDocument, "provider" | "providerModel">,
  status: OllamaStatus | undefined,
) {
  if (model.provider === "anthropic") return true;
  return (
    status?.reachable === true &&
    status.models.some((installed) => installed.name === model.providerModel)
  );
}

const SNAPSHOT = /-\d{8}$/;

// The adapter's price of an id, the way its own `costOf` finds it: an own key
// (never `constructor`), else the id without a trailing `-YYYYMMDD` snapshot.
function tablePrice(id: string): ModelPrice | undefined {
  if (Object.hasOwn(ANTHROPIC_PRICES, id)) return ANTHROPIC_PRICES[id];
  return SNAPSHOT.test(id) ? tablePrice(id.replace(SNAPSHOT, "")) : undefined;
}

// What a model charges per million tokens: the document's own, else the
// adapter's table, else (Ollama, or an id the table lacks) nothing.
export function priceOf(
  model: Pick<ModelDocument, "provider" | "providerModel" | "prices">,
) {
  if (model.provider === "ollama") return null;
  return model.prices ?? tablePrice(model.providerModel) ?? null;
}

const providerNames = {
  anthropic: "ANTHROPIC",
  ollama: "OLLAMA",
} as const satisfies Record<ModelProvider, string>;

const usageNames = {
  companion: "COMPANION",
  assistant: "ASSISTANT",
  both: "BOTH",
} as const satisfies Record<ModelUsage, string>;

const samplersViewOf = (
  model: ModelDocument,
): NonNullable<Model["samplers"]> | null => {
  if (model.provider !== "ollama") return null;
  const stored = model.samplers ?? {};
  const effective = samplersOf(model);
  const setting = (field: SamplerField) => ({
    value: effective[field],
    default: SAMPLER_DEFAULTS[field],
    isDefault: stored[field] === undefined,
    min: SAMPLER_BOUNDS[field].min,
    max: SAMPLER_BOUNDS[field].max,
  });
  return {
    temperature: setting("temperature"),
    topP: setting("topP"),
    minP: setting("minP"),
    repeatPenalty: setting("repeatPenalty"),
    repeatLastN: setting("repeatLastN"),
    presencePenalty: setting("presencePenalty"),
    frequencyPenalty: setting("frequencyPenalty"),
  };
};

export function viewOf(
  model: ModelDocument,
  status: OllamaStatus | undefined,
  // The prompt note is the administrators'.
  withNote = true,
): Model {
  const price = priceOf(model);
  return {
    id: model._id,
    provider: providerNames[model.provider],
    label: model.label,
    name: realName(model.provider, model.providerModel),
    capabilities: model.capabilities.map((name) => capabilityNames[name]),
    contextWindow: model.contextWindow,
    available: isAvailable(model, status),
    enabled: model.enabled,
    unfiltered: isUnfiltered(model),
    usage: usageNames[usageOf(model)],
    inputPrice: price?.input ?? null,
    outputPrice: price?.output ?? null,
    samplers: samplersViewOf(model),
    promptNote: withNote && model.promptNote ? model.promptNote : null,
  };
}

const modelProviderRank = (model: Pick<ModelDocument, "provider">) =>
  model.provider === "anthropic" ? 0 : 1;

// Claude first, then each provider's models by name.
export const inCatalogueOrder = (a: ModelDocument, b: ModelDocument) =>
  modelProviderRank(a) - modelProviderRank(b) ||
  a.label.localeCompare(b.label) ||
  a._id.localeCompare(b._id);

// A logger that says each distinct `name` at most once a minute: a store that
// is down fails every request, and the log should not.
export function oncePerMinute(
  log: (message: string) => void,
  now: () => number,
) {
  const last = new Map<string, number>();
  return (name: string, message: string) => {
    const at = now();
    const before = last.get(name);
    if (before !== undefined && at - before < 60_000) return;
    last.set(name, at);
    log(message);
  };
}

// The code of a store failure, never its message (which may carry a key).
export const failureCode = (error: unknown) =>
  error instanceof Error
    ? (((error as { code?: unknown }).code as string | undefined) ?? error.name)
    : "unknown";
