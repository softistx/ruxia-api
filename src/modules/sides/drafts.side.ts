import { appMongo } from "../../config/db";
import { isPlayMode } from "../../shared/play";
import type { TeamDefaults } from "../admin";
import type { BudgetsService } from "../budgets";
import { SpendRecorder } from "../conversations";
import type { ModelsService } from "../models";
import { DraftsService, type PersonasService } from "../personas";
import { type ServiceDeps, statusWarning } from "./deps";

// The AI-assisted persona drafts, for a request: the catalogue picks the
// generator, the budgets stop it, and a draft counts as a message of the
// member's spend.
export function draftsSide(
  deps: ServiceDeps,
  shared: {
    modelCatalogue: ModelsService;
    teamDefaults: TeamDefaults;
    budgets: BudgetsService;
    personas: PersonasService;
  },
) {
  const warn = (message: string) => statusWarning("drafts", message);
  const recorder = new SpendRecorder(appMongo, warn, deps.now);
  return new DraftsService(
    shared.modelCatalogue,
    shared.teamDefaults,
    shared.budgets,
    {
      record: async (model, usage) => {
        if (deps.viewer) await recorder.record(deps.viewer.id, model, usage);
      },
    },
    deps.throttle.drafts,
    deps.adapters,
    shared.personas,
    (id) => shared.personas.editable(id),
    isPlayMode(deps.request),
    deps.viewer,
    warn,
  );
}
