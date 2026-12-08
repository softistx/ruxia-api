import type { ModelDocument } from "./models.model";

// Who a model is for, as an administrator set it: the Compagnons space, the
// Assistants space, or both. Absent on a row stored before the field existed:
// read as `both`, so nothing changes for existing data.
export const modelUsages = ["companion", "assistant", "both"] as const;
export type ModelUsage = (typeof modelUsages)[number];

// The persona types a usage can serve (the persona's `type`).
type SpaceType = "companion" | "assistant";

export const usageOf = (
  model: Pick<ModelDocument, "usage"> | null | undefined,
): ModelUsage => model?.usage ?? "both";

// Whether a model of that usage may serve a persona of that type: `both`
// serves either, the others only their own.
export const usageAllows = (usage: ModelUsage, type: SpaceType): boolean =>
  usage === "both" || usage === type;

// The `models` query's `usage` argument: the models whose usage matches, the
// `both` ones included. No argument lists them all.
export const matchesUsage = (
  model: Pick<ModelDocument, "usage">,
  wanted: ModelUsage | null | undefined,
): boolean => {
  if (wanted === undefined || wanted === null || wanted === "both") return true;
  return usageAllows(usageOf(model), wanted);
};
