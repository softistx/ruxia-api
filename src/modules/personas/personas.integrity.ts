// What the personas module needs of the others, as ports the registry passes
// (never defaulted). `ModelsService` implements `PersonaModels`.
export interface PersonaModels {
  // Whether the catalogue holds the model and an administrator enabled it.
  // Availability is not asked: an Ollama model that is offline is accepted.
  enabled(id: string): Promise<boolean>;
  // Whether an administrator marked the model unfiltered: what a mature
  // persona needs.
  unfiltered(id: string): Promise<boolean>;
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

// Which of the ids are live, enabled MCP servers: what a persona may newly
// enable. `McpServersService` implements it.
export interface PersonaMcpServers {
  usable(ids: readonly string[]): Promise<ReadonlySet<string>>;
}
