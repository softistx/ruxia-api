import { appMongo } from "../../config/db";
import type { TeamDefaults } from "../admin";
import type { BudgetsService } from "../budgets";
import { SpendRecorder } from "../conversations";
import type { ModelsService } from "../models";
import type { PersonasService } from "../personas";
import type { SkillsService } from "../skills";
import { StudioGenerator, StudioService, type StudioTargets } from "../studio";
import type { MessageTemplatesService } from "../templates";
import { type ServiceDeps, statusWarning } from "./deps";

// The Studio's AI drafts, for a request: the catalogue picks the generator,
// the budgets stop it, a generation counts as a message of the member's spend
// and against the same limit as the persona drafts; saving goes through the
// assistants', skills' and templates' own services.
export function studioSide(
  deps: ServiceDeps,
  shared: {
    modelCatalogue: ModelsService;
    teamDefaults: TeamDefaults;
    budgets: BudgetsService;
    personas: PersonasService;
    skills: SkillsService;
    templates: MessageTemplatesService;
  },
) {
  const warn = (message: string) => statusWarning("studio", message);
  const recorder = new SpendRecorder(appMongo, warn, deps.now);
  const generator = new StudioGenerator(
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
    deps.viewer,
    warn,
  );
  const targets: StudioTargets = {
    create: async (kind, fields) => {
      const text = (name: string) => fields[name] ?? "";
      if (kind === "skill") {
        const skill = await shared.skills.create({
          name: text("name"),
          description: text("description"),
          instructions: text("instructions"),
        });
        return String(skill._id);
      }
      if (kind === "template") {
        const template = await shared.templates.create({
          name: text("name"),
          body: text("body"),
        });
        return String(template._id);
      }
      const persona = await shared.personas.create({
        name: text("name"),
        description: text("description"),
      });
      const id = String(persona._id);
      await shared.personas.update(id, {
        tagline: text("tagline"),
        scenario: text("scenario"),
        greeting: text("greeting"),
      });
      return id;
    },
  };
  return new StudioService(appMongo, deps.viewer, generator, targets);
}
