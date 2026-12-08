import type DataLoader from "dataloader";
import { appMongo } from "../../config/db";
import type { TeamDefaults } from "../admin";
import { PersonaConversationsService } from "../conversations";
import type { McpServersService } from "../mcp-servers";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";
import { AvatarsService, NicknamesService, PersonasService } from "../personas";
import type { ProjectsService } from "../projects";
import type { SkillsService } from "../skills";
import type { ServiceDeps } from "./deps";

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
    new AvatarsService(appMongo),
    shared.projects,
    shared.mcpServers,
    shared.skills,
    deps.viewer,
    (id) => shared.owners.load(id),
    () => shared.teamDefaults.defaultModelId(),
    nicknames,
    new PersonaConversationsService(appMongo, deps.viewer, deps.now),
  );
  return { personas, nicknames };
}
