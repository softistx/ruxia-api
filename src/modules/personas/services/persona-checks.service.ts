import type { Viewer } from "../../../auth/viewer";
import type { FieldIssue } from "../../../shared/errors";
import { anySexualMinorContent } from "../../../shared/minors";
import { minorContent, modelUnavailable } from "../personas.errors";
import type {
  AvatarClaims,
  PersonaMcpServers,
  PersonaModels,
  PersonaProjects,
} from "../personas.integrity";

// What a persona's input must refer to, checked against the viewer's own
// things, for one request: the default model, the avatar file, the projects
// and the MCP servers.
export class PersonaChecksService {
  constructor(
    private readonly models: PersonaModels,
    private readonly avatars: AvatarClaims,
    private readonly projects: PersonaProjects,
    private readonly mcpServers: PersonaMcpServers,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("personas: an operation needs a viewer");
    return this.viewer.id;
  }

  // The default model must exist and be enabled; being offline is fine.
  async requireModel(id: string) {
    if (!(await this.models.enabled(id))) throw modelUnavailable();
  }

  // The legal floor, whatever the persona's flags: its texts never pair sexual
  // content with a minor.
  requireNoMinorContent(texts: readonly (string | null | undefined)[]) {
    if (anySexualMinorContent(texts)) throw minorContent();
  }

  // An avatar, cover or chat background key is the viewer's to link when they
  // uploaded it.
  async linkIssues(input: {
    avatarKey?: string | null | undefined;
    coverKey?: string | null | undefined;
    chatBackgroundKey?: string | null | undefined;
  }): Promise<FieldIssue[]> {
    const keys = (["avatarKey", "coverKey", "chatBackgroundKey"] as const)
      .map((path) => [path, input[path]] as const)
      .filter(
        (entry): entry is readonly [(typeof entry)[0], string] =>
          typeof entry[1] === "string",
      );
    const claimed = await Promise.all(
      keys.map(([, key]) => this.avatars.uploadedBy(this.actor, key)),
    );
    return keys.flatMap(([path], index) =>
      claimed[index] ? [] : [{ path, code: "validation.errors.invalid" }],
    );
  }

  // Every project a persona is bound to is one of the viewer's own live ones:
  // another member's, a deleted one or an unknown id is `projects.errors.not-found`
  // on `projectIds.<i>`.
  async projectIssues(
    ids: readonly string[] | null | undefined,
  ): Promise<FieldIssue[]> {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const owned = await this.projects.owned(ids);
    return ids.flatMap((id, index) =>
      owned.has(id)
        ? []
        : [{ path: `projectIds.${index}`, code: "projects.errors.not-found" }],
    );
  }

  // Only a server the persona newly enables must be a live, enabled one: an id
  // already stored passes (the server may have been disabled or deleted since,
  // and the runs ignore it). Else `mcp-servers.errors.not-found` on
  // `tools.mcpServerIds.<i>`.
  async mcpIssues(
    ids: readonly string[] | null | undefined,
    stored: readonly string[],
  ): Promise<FieldIssue[]> {
    if (!Array.isArray(ids)) return [];
    const added = ids.filter((id) => !stored.includes(id));
    if (added.length === 0) return [];
    const usable = await this.mcpServers.usable(added);
    return ids.flatMap((id, index) =>
      stored.includes(id) || usable.has(id)
        ? []
        : [
            {
              path: `tools.mcpServerIds.${index}`,
              code: "mcp-servers.errors.not-found",
            },
          ],
    );
  }
}
