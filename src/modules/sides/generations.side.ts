import { appMongo } from "../../config/db";
import { isPlayMode } from "../../shared/play";
import type { TeamDefaults } from "../admin";
import type { BudgetsService } from "../budgets";
import { SpendRecorder } from "../conversations";
import {
  type GenerationPersonas,
  GenerationsService,
  GenerationWriter,
  TemplatesService,
} from "../generations";
import type { ModelsService } from "../models";
import type { PersonasService } from "../personas";
import { type ServiceDeps, statusWarning } from "./deps";

const NOT_FOUND = "personas.errors.not-found";

// The studio reads and writes personas through the personas' own service, so
// that their rights, limits and legal floor hold: a persona is read as a
// conversation reads it, and a field is set as `updatePersona` sets it.
function personasPort(personas: PersonasService): GenerationPersonas {
  const read = (id: string) => personas.find(id);
  return {
    read,
    readOrNull: async (id) => {
      try {
        return await read(id);
      } catch (error) {
        const code = (error as { extensions?: { code?: unknown } }).extensions
          ?.code;
        if (code === NOT_FOUND) return null;
        throw error;
      }
    },
    apply: (id, field, text) => personas.update(id, { [field]: text }),
  };
}

// The generation studio, for a request: the catalogue picks the writer, the
// budgets stop it, the drafts' hourly limit applies, and each text counts as a
// message of the member's spend.
export function generationsSide(
  deps: ServiceDeps,
  shared: {
    modelCatalogue: ModelsService;
    teamDefaults: TeamDefaults;
    budgets: BudgetsService;
    personas: PersonasService;
  },
) {
  const warn = (message: string) => statusWarning("generations", message);
  const recorder = new SpendRecorder(appMongo, warn, deps.now);
  const writer = new GenerationWriter(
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
    isPlayMode(deps.request),
    deps.viewer,
    warn,
  );
  const generationTemplates = new TemplatesService(
    appMongo,
    shared.personas,
    deps.viewer,
  );
  const generations = new GenerationsService(
    appMongo,
    writer,
    personasPort(shared.personas),
    generationTemplates,
    isPlayMode(deps.request),
    deps.viewer,
    deps.now,
  );
  return { generations, generationTemplates };
}
