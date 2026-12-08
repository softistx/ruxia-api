import { appMongo } from "../../config/db";
import { isPlayMode } from "../../shared/play";
import { TeamDefaults } from "../admin";
import { ArtifactsPurge, ArtifactsRunsService } from "../artifacts";
import { AttachmentsPurge, AttachmentsService } from "../attachments";
import type { BudgetsService } from "../budgets";
import {
  ConversationEraser,
  combinedActionTools,
  conversationsServices,
} from "../conversations";
import { type McpServersService, mcpActionTools } from "../mcp-servers";
import { type MemoryService, memoryActionTools } from "../memory";
import type { ModelsService } from "../models";
import type { NicknamesService, PersonasService } from "../personas";
import { ProjectSearchService, type ProjectsService } from "../projects";
import type { SkillsService } from "../skills";
import { audioTranscriber, clipsOf } from "../voice";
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
    audioTranscriber({
      clips: clipsOf(
        deps.media,
        (message) => statusWarning("voice", message),
        deps.now,
      ),
      voice: deps.voice,
      throttle: deps.throttle,
      viewer: deps.viewer,
      signal: deps.request.signal,
    }),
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
    play: isPlayMode(deps.request),
    media: deps.media,
    exports: deps.throttle.exports,
    resets: deps.throttle.resets,
    erasure: new ConversationEraser(
      appMongo,
      deps.media,
      new AttachmentsPurge(appMongo, deps.media, (message) =>
        statusWarning("attachments", message),
      ),
      new ArtifactsPurge(appMongo),
    ),
    warn: statusWarning,
    now: deps.now,
  });
  return { attachments, ...chat };
}
