import type DataLoader from "dataloader";
import { isSuperAdmin } from "../../auth/access";
import { appMongo } from "../../config/db";
import { isPlayMode } from "../../shared/play";
import type { TeamDefaults } from "../admin";
import { PersonaConversationsService } from "../conversations";
import type { McpServersService } from "../mcp-servers";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";
import { AvatarsService, NicknamesService, PersonasService } from "../personas";
import type { ProjectsService } from "../projects";
import type { SkillsService } from "../skills";
import { avatarMaturity, type ServiceDeps } from "./deps";

type Owner = Awaited<ReturnType<MembersService["namesOf"]>>[number];

// What the personas are built from: the services the other sides share.
export type PersonasShared = {
  members: MembersService;
  teamDefaults: TeamDefaults;
  owners: DataLoader<string, Owner>;
  modelCatalogue: ModelsService;
  projects: ProjectsService;
  mcpServers: McpServersService;
  skills: SkillsService;
};

// The personas and their nicknames, for a request.
export function personasSide(deps: ServiceDeps, shared: PersonasShared) {
  const nicknames = new NicknamesService(appMongo, deps.viewer, () =>
    shared.members.nameOfViewer(),
  );
  const personas = new PersonasService(
    appMongo,
    shared.modelCatalogue,
    new AvatarsService(
      appMongo,
      avatarMaturity(
        appMongo,
        (id) => id === deps.viewer?.id && isSuperAdmin(deps.viewer),
      ),
    ),
    shared.projects,
    shared.mcpServers,
    shared.skills,
    deps.viewer,
    (id) => shared.owners.load(id),
    () => shared.teamDefaults.defaultModelId(),
    {
      // The 18+ layer is the super admin's: nobody else may open or make a
      // mature persona, whatever the team's switch and their confirmation.
      allowed: async () =>
        isSuperAdmin(deps.viewer) &&
        (await shared.teamDefaults.allowMaturePersonas()),
      confirmed: async () =>
        isSuperAdmin(deps.viewer) && (await shared.members.adultConfirmed()),
      play: isPlayMode(deps.request),
    },
    nicknames,
    new PersonaConversationsService(appMongo, deps.viewer, deps.now),
  );
  return { personas, nicknames };
}
