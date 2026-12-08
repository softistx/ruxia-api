import type { Usage } from "@softistx/ai-core";
import type { ModelDocument } from "../models";

// What the personas module needs of the others, as ports the registry passes
// (never defaulted). `ModelsService` implements `PersonaModels`.
export interface PersonaModels {
  // Whether the catalogue holds the model and an administrator enabled it.
  // Availability is not asked: an Ollama model that is offline is accepted.
  enabled(id: string): Promise<boolean>;
}

// Who uploaded an avatar file, and who may use it: `AvatarsService`
// implements it.
export interface AvatarClaims {
  // Whether `viewerId` uploaded `key` (so may link it to a persona).
  uploadedBy(viewerId: string, key: string): Promise<boolean>;
}

// What a persona shows of its owner: the member's id and name, nothing else.
export interface PersonaOwner {
  id: string;
  name: string;
}

// Which of the ids are the member's own live projects: what a persona may be
// bound to. `ProjectsService` implements it.
export interface PersonaProjects {
  owned(ids: readonly string[]): Promise<ReadonlySet<string>>;
}

// What deleting a persona does to the conversations held with it: they are
// soft-deleted too, every owner's. `PersonaConversationsService`
// (conversations) implements it.
export interface PersonaConversations {
  deleteOf(personaId: string): Promise<void>;
}

// Which of the ids are live, enabled MCP servers: what a persona may newly
// enable. `McpServersService` implements it.
export interface PersonaMcpServers {
  usable(ids: readonly string[]): Promise<ReadonlySet<string>>;
}

// What the persona drafts need of the model catalogue: `ModelsService`
// implements it.
export interface DraftModels {
  // The model, refused (not found, disabled, offline) when it cannot answer.
  requireAvailable(id: string): Promise<ModelDocument>;
  // The first enabled model, local ones first, or null.
  firstEnabled(): Promise<ModelDocument | null>;
}

// The admin setting that names the drafts' model: `TeamDefaults` implements it.
export interface DraftSettings {
  personaGeneratorModelId(): Promise<string | null>;
}

// The member's budget stop: `BudgetsService` implements it.
export interface DraftBudget {
  requireWithin(provider: string): Promise<void>;
}

// Where a draft's usage is counted, as one message of the member's spend:
// `SpendRecorder` (conversations) implements it.
export interface DraftSpend {
  record(model: ModelDocument, usage: Usage): Promise<void>;
}
