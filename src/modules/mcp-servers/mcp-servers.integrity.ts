import type { PersonasService } from "../personas";

// What the MCP tools need of the personas: a proposed action is confirmed with
// the tools of the persona its conversation started with (a deleted one
// included). `PersonasService` implements it; the registry passes it.
export type McpPersonas = Pick<PersonasService, "findIncludingDeleted">;
