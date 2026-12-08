import type { AnyTool } from "@softistx/ai-core";
import type { ArtifactsRunsService } from "../artifacts";
import type { AttachmentsService } from "../attachments";
import type { BudgetsService } from "../budgets/budgets.service";
import type { McpServersService } from "../mcp-servers";
import type { MemoryService } from "../memory";
import type { ModelsService } from "../models";
import type { NicknamesService, PersonasService } from "../personas";
import type { ProjectSearchService, ProjectsService } from "../projects";
import type { SkillsService } from "../skills";
import type { ConversationDocument } from "./models";

// What the conversations need of the other modules, as ports the registry
// passes (never defaulted): `ModelsService` and `PersonasService` implement
// them.
// `enabled` is the start's and the model change's check (an offline Ollama
// model passes); `requireAvailable` is the send's.
// `providerOf` tells a paid model from a free one before the budget check.
export type ConversationModels = Pick<
  ModelsService,
  "enabled" | "requireAvailable" | "providerOf" | "unfiltered"
>;

// What the runs need of the budgets: the send stop (a paid model is refused
// once the month's budget is spent) and the alert check once a run ended.
export type ConversationBudgets = Pick<
  BudgetsService,
  "requireWithin" | "checkAlert"
>;

// What `{{user}}` reads in the persona's texts: the member's nickname for it,
// else their display name.
export type ConversationNicknames = Pick<NicknamesService, "userNameFor">;

// `sealed` closes a mature persona's snapshot avatar to a viewer who may not
// open it. `find` is what starting reads (the viewer's own or a TEAM persona, not
// deleted); `findIncludingDeleted` what an existing conversation shows.
export type ConversationPersonas = Pick<
  PersonasService,
  "find" | "findIncludingDeleted" | "requireOpenable" | "sealed"
>;

// What the sends and the runs need of the attachments: the ids a send names
// checked (`require`), linked to the message in its transaction (`link`), and
// read for the model (`expand`, after `prepare` gave a PDF its text). `AttachmentsService` implements it.
export type ConversationAttachments = Pick<
  AttachmentsService,
  "require" | "link" | "expand" | "prepare" | "transcribe"
>;

// What a run takes of the memory: the facts for the system prompt and the
// tools, when the persona enables memory; and `clear`, which a companion's
// reset empties it with. `MemoryService` implements it.
export type ConversationMemory = Pick<MemoryService, "kit" | "clear">;

// What a run takes of the artifacts: the `create_artifact` and
// `update_artifact` tools, when the persona enables them.
// `ArtifactsRunsService` implements it.
export type ConversationArtifacts = Pick<ArtifactsRunsService, "kit">;

// What a run takes of the projects: the instructions for the system prompt and
// the `search_project` tool, when the conversation (or its persona) has a
// project. `ProjectSearchService` implements it.
export type ConversationProjects = Pick<ProjectSearchService, "kit">;

// What a run takes of the MCP servers: the allow-listed tools of the servers
// its persona enables (the owner's own conversation, a model that calls
// tools), and how to close them once the run ended. `McpServersService`
// implements it; it never throws.
export type ConversationMcp = Pick<McpServersService, "kit">;

// What a conversation asks of the projects when it joins one: that the id is
// the member's own live project. `ProjectsService` implements it.
export type ConversationProjectLookup = Pick<ProjectsService, "require">;

// The tools a proposed action's name is looked up in when it is confirmed, for
// the conversation that proposed it. Memory's and the MCP servers'.
// The kit is closed once the action ran (an MCP connection is open for it).
export interface ActionToolKit {
  tools: AnyTool[];
  close(): Promise<void>;
}

export interface ConversationActionTools {
  toolsFor(conversation: ConversationDocument): Promise<ActionToolKit>;
}

// What a send takes of the skills: the ones the member forces and the attached
// ones, read only when the viewer may read them. `SkillsService` implements it.
export type ConversationSkills = Pick<SkillsService, "readable">;
