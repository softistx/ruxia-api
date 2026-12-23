import type { Usage } from "@softistx/ai-core";
import type { ModelDocument } from "../models";

// What the personas module needs of the others, as ports the registry passes
// (never defaulted). `ModelsService` implements `PersonaModels`.
export interface PersonaModels {
  // Whether the catalogue holds the model and an administrator enabled it.
  // Availability is not asked: an Ollama model that is offline is accepted.
  enabled(id: string): Promise<boolean>;
  // Whether an administrator marked the model unfiltered: what a mature
  // persona needs.
  unfiltered(id: string): Promise<boolean>;
  // Who the model is for, as an administrator set it (`both` when never set).
  usage(id: string): Promise<"companion" | "assistant" | "both">;
}

// What a mature persona asks of the team and of the viewer: whether the team's
// administrators allow mature personas, and whether the viewer confirmed being
// 18 or older. `TeamDefaults` and `MembersService` implement the two.
// `play` is "mode Play" (the Play Store app): mature personas are refused.
export interface PersonaMaturity {
  allowed(): Promise<boolean>;
  confirmed(): Promise<boolean>;
  play: boolean;
}

// What reading a TEAM persona's avatar asks about maturity: the team's
// switch, and whether the given member confirmed being 18 or older (the
// media routes have no request-bound members service).
export interface AvatarMaturity {
  allowed(): Promise<boolean>;
  confirmedBy(viewerId: string): Promise<boolean>;
  // Whether the member is a super admin: companions, mature or not, are theirs
  // alone, so their files are served to no one else.
  companionsOpen(viewerId: string): boolean;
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
  // The first enabled, unfiltered local model that is available, or null.
  firstUnfiltered(): Promise<ModelDocument | null>;
  // The first enabled model that is available and not unfiltered, local ones
  // first, or null.
  firstAvailable(): Promise<ModelDocument | null>;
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
