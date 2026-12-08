// The sampler settings of a model (pure rules). Only Ollama models carry them:
// a Claude model is left to the provider's own defaults. A stored value
// overrides the default; an absent one means "the default".

export const samplerFields = [
  "temperature",
  "topP",
  "minP",
  "repeatPenalty",
  "repeatLastN",
  "presencePenalty",
  "frequencyPenalty",
] as const;
export type SamplerField = (typeof samplerFields)[number];

export type Samplers = Record<SamplerField, number>;
// What a model document stores: only the values an administrator set.
export type StoredSamplers = { [K in SamplerField]?: number | undefined };

// The default profile: balanced, with a light push against repeats.
export const SAMPLER_DEFAULTS: Samplers = {
  temperature: 0.7,
  topP: 0.9,
  minP: 0.05,
  repeatPenalty: 1.05,
  repeatLastN: 64,
  presencePenalty: 0,
  frequencyPenalty: 0,
};

export const SAMPLER_BOUNDS: Record<
  SamplerField,
  { min: number; max: number; integer?: true }
> = {
  temperature: { min: 0, max: 2 },
  topP: { min: 0, max: 1 },
  minP: { min: 0, max: 1 },
  repeatPenalty: { min: 1, max: 1.5 },
  repeatLastN: { min: 0, max: 512, integer: true },
  presencePenalty: { min: 0, max: 1 },
  frequencyPenalty: { min: 0, max: 1 },
};

// The effective values: what is stored over the default.
export function samplersOf(model: {
  samplers?: StoredSamplers | undefined;
}): Samplers {
  const stored = model.samplers ?? {};
  const out = { ...SAMPLER_DEFAULTS };
  for (const field of samplerFields) {
    const value = stored[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

// Whether a value sits inside its field's bounds (an integer where required).
export function inBounds(field: SamplerField, value: number): boolean {
  const { min, max, integer } = SAMPLER_BOUNDS[field];
  if (!Number.isFinite(value) || value < min || value > max) return false;
  return integer !== true || Number.isInteger(value);
}

// The first field of `input` that is out of bounds, undefined when all are in.
export function firstOutOfBounds(
  input: Partial<Record<SamplerField, number | null | undefined>>,
): SamplerField | undefined {
  return samplerFields.find((field) => {
    const value = input[field];
    return value !== undefined && value !== null && !inBounds(field, value);
  });
}

// The stored values after a change: a number sets the field, `null` resets it
// to the default (removed), an omitted field is left as it is.
export function patchedSamplers(
  stored: StoredSamplers | undefined,
  input: Partial<Record<SamplerField, number | null | undefined>>,
): StoredSamplers {
  const next: StoredSamplers = {};
  for (const field of samplerFields) {
    const value = input[field] === undefined ? stored?.[field] : input[field];
    if (value !== null && value !== undefined) next[field] = value;
  }
  return next;
}

// Ollama's `options` keys of the penalties and cut-offs (the temperature has
// its own request field).
export function ollamaOptionsOf(samplers: Samplers) {
  return {
    top_p: samplers.topP,
    min_p: samplers.minP,
    repeat_penalty: samplers.repeatPenalty,
    repeat_last_n: samplers.repeatLastN,
    presence_penalty: samplers.presencePenalty,
    frequency_penalty: samplers.frequencyPenalty,
  };
}

// The longest per-model prompt note.
export const PROMPT_NOTE_LIMIT = 1000;
