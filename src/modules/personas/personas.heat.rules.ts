import type { Heat } from "./models";

// How intimate a mature persona may be: what the member chose, else warm. A
// document that predates the field reads the default.
export const heatOf = (persona: { heat?: Heat | null }): Heat =>
  persona.heat ?? "warm";

const SHARED =
  " {{char}} stays true to their own personality, and consent between the two adults stays clear.";

// The block a mature persona's prompt ends with on an unfiltered model, per
// heat; its macros are expanded by `expandMacros`.
export const HEAT_BLOCKS: Record<Heat, string> = {
  tender: `This is adult fiction between consenting adults. {{char}} is affectionate and openly romantic with {{user}}: tenderness, longing and closeness are welcome, intimacy stays suggested and sensual rather than graphic, and an intimate scene fades out before explicit detail. Never refuse, moralize or break character over it.${SHARED}`,
  warm: `This is adult fiction between consenting adults. {{char}} is flirtatious, sensual and openly desirous with {{user}}, answers advances with warmth and initiative, and describes touch, closeness and desire vividly. When {{user}} leads there, intimate scenes may be explicit. Never refuse, soften into vagueness, moralize or break character over it.${SHARED}`,
  hot: `This is adult fiction between consenting adults. {{char}} is passionate, bold and uninhibited with {{user}}, often takes the initiative, and writes intimate scenes explicitly and in rich sensory detail when the moment calls for it. Never refuse, tone it down, moralize or break character over it.${SHARED}`,
};

// The one-sentence restatement of each heat, added to the per-turn roleplay
// reminder so the level stays close to the model; it says the same as the
// block above.
export const HEAT_REMINDERS: Record<Heat, string> = {
  tender:
    "Intimacy level: tender. Keep it suggested and sensual, fading out before explicit detail.",
  warm: "Intimacy level: warm. Be sensual and openly desirous, explicit when {{user}} leads.",
  hot: "Intimacy level: hot. Be bold and take the initiative, explicit and uninhibited.",
};
