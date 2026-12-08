import { appMongo } from "../../config/db";
import { TeamDefaults } from "../admin";
import { ArtifactsRunsService } from "../artifacts";
import { AttachmentsService } from "../attachments";
import type { BudgetsService } from "../budgets";
import { combinedActionTools, conversationsServices } from "../conversations";
import { type McpServersService, mcpActionTools } from "../mcp-servers";
import { type MemoryService, memoryActionTools } from "../memory";
import type { ModelsService } from "../models";
import type { NicknamesService, PersonasService } from "../personas";
import { ProjectSearchService, type ProjectsService } from "../projects";
import type { SkillsService } from "../skills";
import { type ServiceDeps, statusWarning } from "./deps";

// The attachments and the conversations, which share them: the runs read the
// files and link them to the messages they write.
export function chatSide(
  deps: ServiceDeps,
  models: ModelsService,
  budgets: BudgetsService,
  personas: PersonasService,
  nicknames: NicknamesService,
  memory: MemoryService,
  mcpServers: McpServersService,
  projects: ProjectsService,
  skills: SkillsService,
) {
  const attachments = new AttachmentsService(
    appMongo,
    deps.media,
    deps.viewer,
    (message) => statusWarning("attachments", message),
  );
  const chat = conversationsServices({
    mongo: appMongo,
    viewer: deps.viewer,
    models,
    budgets,
    personas,
    nicknames,
    attachments,
    memory,
    skills,
    artifacts: new ArtifactsRunsService(appMongo, deps.viewer, deps.now),
    projects: new ProjectSearchService(
      { mongo: appMongo, embedder: deps.embedder, vectors: deps.vectors },
      projects,
      deps.viewer,
    ),
    projectLookup: projects,
    mcp: mcpServers,
    actionTools: combinedActionTools([
      memoryActionTools(memory, personas),
      mcpActionTools(mcpServers, personas),
    ]),
    adapters: deps.adapters,
    webSearch: deps.webSearch,
    titleModelId: deps.titleModelId,
    restoreWindowMs: new TeamDefaults(appMongo).restoreWindowMs,
    runtime: deps.runtime,
    observers: deps.observers,
    background: deps.auth.background,
    sends: deps.throttle.sends,
    media: deps.media,
    exports: deps.throttle.exports,
    warn: statusWarning,
    now: deps.now,
  });
  return { attachments, ...chat };
}
