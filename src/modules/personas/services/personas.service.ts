import {
  InvalidCursorError,
  NotFoundError,
  OptimisticLockError,
} from "@softistx/mongo";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type {
  CreatePersonaInput,
  PersonaCatalogueFilter,
  UpdatePersonaInput,
} from "../../../generated/graphql/resolvers";
import { invalidInput } from "../../../shared/errors";
import { cursorScopeOf, toConnection } from "../../../shared/pagination";
import type { PersonaSkills } from "../../skills/skills.integrity";
import { MAX_ATTACHED } from "../../skills/skills.rules";
import type { PersonaDocument } from "../models";
import {
  invalidCursor,
  notFound,
  notOwner,
  tooManySkills,
  versionConflict,
} from "../personas.errors";
import type {
  AvatarClaims,
  PersonaConversations,
  PersonaMcpServers,
  PersonaModels,
  PersonaOwner,
  PersonaProjects,
} from "../personas.integrity";
import { createIssues, updateIssues } from "../personas.rules";
import {
  catalogueQuery,
  changed,
  copyName,
  isPersonaId,
  ownedBy,
  profileOf,
  readableBy,
  updatePatch,
} from "../personas.utils";
import { FeaturedService } from "./featured.service";
import type { NicknamesService } from "./nicknames.service";
import { PersonaChecksService } from "./persona-checks.service";

// The admin's featuring is not the owner's edit: a silent update leaves the
// version and `updatedAt` alone, so an open edit form is not refused.
const silent = { audit: false } as const;

type Page = {
  first?: number | null | undefined;
  after?: string | null | undefined;
};

// The personas, for one request: the resolver ran the guard first (member for
// all of it, admin for the featuring). A member reads their own and the
// team's, changes their own only; another member's PRIVATE persona is
// `not-found`, whatever the role, the admin's included.
export class PersonasService {
  // What the input refers to, and the admin's featuring: collaborators of the
  // same request.
  private readonly checks: PersonaChecksService;
  private readonly featured: FeaturedService;

  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    models: PersonaModels,
    avatars: AvatarClaims,
    projects: PersonaProjects,
    mcpServers: PersonaMcpServers,
    private readonly skills: PersonaSkills,
    private readonly viewer: Viewer | null,
    // A member's id and name, batched per request (`PersonaOwner`).
    private readonly owners: (id: string) => Promise<PersonaOwner>,
    // The model a new persona gets when none is chosen (admin settings).
    private readonly defaultModelId: () => Promise<string | null>,
    // The member's nickname for a persona they may read.
    private readonly nicknames: Pick<NicknamesService, "set">,
    // The conversations held with a persona, deleted with it.
    private readonly conversations: PersonaConversations,
  ) {
    this.checks = new PersonaChecksService(
      models,
      avatars,
      projects,
      mcpServers,
      viewer,
    );
    this.featured = new FeaturedService(mongo, viewer);
  }

  // Who owns a persona the viewer already read.
  ownerOf(ownerId: string) {
    return this.owners(ownerId);
  }

  // The acting account: reached only past the guards.
  private get actor() {
    if (!this.viewer) throw new Error("personas: an operation needs a viewer");
    return this.viewer.id;
  }

  private get personas() {
    return this.mongo.as(this.actor).db.personas;
  }

  // The signed-in member's own personas, most recently changed first.
  async list(args: Page) {
    return this.page(args, {
      filter: { ownerId: this.actor },
      orderBy: "updatedAt",
      direction: "desc",
      scope: cursorScopeOf("personas", [this.actor]),
    });
  }

  // The TEAM personas: by name, or the featured ones in the admin's order.
  catalogue(
    args: Page & { filter?: PersonaCatalogueFilter | null | undefined },
  ) {
    const { filter, orderBy, scope } = catalogueQuery(args.filter);
    return this.page(args, {
      filter,
      orderBy,
      scope,
      collation: { locale: "en", strength: 2 },
    });
  }

  // A persona the viewer may read and start a conversation with: their own or
  // a team one, not deleted. Anything else is 404, a PRIVATE one of someone
  // else included.
  find(id: string): Promise<PersonaDocument> {
    return this.read(id);
  }

  // Sets (or clears) the member's nickname for a persona they may read: the
  // persona is read first, so another member's PRIVATE one is `not-found`. Answers the persona.
  async setNickname(id: string, nickname: string | null | undefined) {
    const persona = await this.read(id);
    await this.nicknames.set(id, nickname);
    return persona;
  }

  private async read(id: string): Promise<PersonaDocument> {
    if (!isPersonaId(id)) throw notFound();
    const found = await this.personas.findById(id);
    if (!found || !readableBy(found, this.actor)) throw notFound();
    return found;
  }

  // What a conversation reads to show the persona it started with, even once
  // the persona was deleted: the same readers as `find` (the owner, or anyone
  // for a TEAM persona), `deletedAt` set when it is gone. The conversations'
  // snapshot of name and avatar covers the display; this serves the rest.
  async findIncludingDeleted(id: string): Promise<PersonaDocument> {
    if (!isPersonaId(id)) throw notFound();
    const found = await this.personas.findById(id, { withDeleted: true });
    if (!found || !readableBy(found, this.actor)) throw notFound();
    return found;
  }

  async create(input: CreatePersonaInput): Promise<PersonaDocument> {
    const profile = profileOf(input);
    const issues = [
      ...createIssues(input),
      ...(await this.checks.linkIssues(input)),
    ];
    if (issues.length > 0) throw invalidInput(issues);
    const defaultModelId =
      input.defaultModelId ?? (await this.defaultModelId());
    if (defaultModelId === null) {
      throw invalidInput([
        { path: "defaultModelId", code: "validation.errors.required" },
      ]);
    }
    await this.checks.requireModel(defaultModelId);
    this.checks.requireNoMinorContent([input.name, input.description]);
    return this.personas.create({
      ...profile,
      ownerId: this.actor,
      name: input.name.trim(),
      avatarKey: input.avatarKey ?? null,
      defaultModelId,
    });
  }

  // Changes what the input names of the member's own persona. A `version`
  // names the one the client read: another write since is a conflict.
  async update(id: string, input: UpdatePersonaInput) {
    const persona = await this.owned(id);
    const issues = [
      ...updateIssues(input),
      ...(await this.checks.linkIssues({
        avatarKey: changed(input.avatarKey, persona.avatarKey),
        coverKey: changed(input.coverKey, persona.coverKey),
        chatBackgroundKey: changed(
          input.chatBackgroundKey,
          persona.chatBackgroundKey,
        ),
      })),
      ...(await this.checks.projectIssues(input.projectIds)),
      ...(await this.checks.mcpIssues(
        input.tools?.mcpServerIds,
        persona.tools.mcpServerIds,
      )),
    ];
    if (issues.length > 0) throw invalidInput(issues);
    this.checks.requireNoMinorContent([
      input.name,
      input.tagline,
      input.description,
      input.scenario,
      input.greeting,
    ]);
    if (
      typeof input.defaultModelId === "string" &&
      input.defaultModelId !== persona.defaultModelId
    ) {
      await this.checks.requireModel(input.defaultModelId);
    }
    try {
      return await this.personas.update(id, {
        ...updatePatch(persona, input),
        ...(typeof input.version === "number" && { version: input.version }),
      });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // A PRIVATE copy owned by the viewer (its model may be disabled since: the
  // copy is theirs to edit, and a conversation refuses a disabled model), of their own persona or a team one.
  // What belongs to another owner (their MCP servers, their projects) is not
  // copied.
  async duplicate(id: string): Promise<PersonaDocument> {
    const source = await this.find(id);
    const own = ownedBy(source, this.actor);
    return this.personas.create({
      roleplay: source.roleplay,
      replyLength: source.replyLength,
      greeting: source.greeting,
      coverKey: source.coverKey,
      chatBackgroundKey: source.chatBackgroundKey,
      ownerId: this.actor,
      name: copyName(source.name, this.viewer?.locale ?? "fr"),
      avatarKey: source.avatarKey,
      tagline: source.tagline,
      description: source.description,
      scenario: source.scenario,
      defaultModelId: source.defaultModelId,
      tools: own ? source.tools : { ...source.tools, mcpServerIds: [] },
      projectIds: own ? source.projectIds : [],
      voiceId: source.voiceId,
      visibility: "private",
    });
  }

  // Soft delete: the document and its avatar file are kept (a restored
  // conversation still reads its snapshot), and the conversations held with
  // the persona are soft-deleted with it, every owner's.
  async remove(id: string): Promise<string> {
    const persona = await this.owned(id);
    try {
      if (persona.featured) {
        await this.personas.update(
          id,
          { featured: false, featuredRank: null },
          silent,
        );
      }
      await this.personas.delete(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
    await this.conversations.deleteOf(id);
    return id;
  }

  // Features a TEAM persona last in the order, or unfeatures it (the admin's).
  setFeatured(id: string, featured: boolean) {
    return this.featured.setFeatured(id, featured);
  }

  // The featured order: `ids` first, then the others (the admin's).
  reorderFeatured(ids: readonly string[]) {
    return this.featured.reorderFeatured(ids);
  }

  // The legal floor for texts the viewer wrote or a model drafted: never
  // sexual content with a minor (`personas.errors.minor-content`).
  requireNoMinorContent(texts: readonly (string | null | undefined)[]) {
    this.checks.requireNoMinorContent(texts);
  }

  // Attaches a skill the viewer may read to their own persona (idempotent,
  // at most 10). An unreadable skill is `invalid` on `skillId`.
  async attachSkill(personaId: string, skillId: string) {
    const persona = await this.owned(personaId);
    const usable = await this.skills.usable([skillId]);
    if (!usable.has(skillId)) {
      throw invalidInput([
        { path: "skillId", code: "skills.errors.not-found" },
      ]);
    }
    if (persona.skillIds.includes(skillId)) return persona;
    if (persona.skillIds.length >= MAX_ATTACHED) throw tooManySkills();
    return this.personas.update(personaId, {
      skillIds: [...persona.skillIds, skillId],
    });
  }

  // Detaches a skill from the viewer's own persona (nothing happens when it
  // was not attached).
  async detachSkill(personaId: string, skillId: string) {
    const persona = await this.owned(personaId);
    if (!persona.skillIds.includes(skillId)) return persona;
    return this.personas.update(personaId, {
      skillIds: persona.skillIds.filter((id) => id !== skillId),
    });
  }

  // The skills attached to a persona that the viewer may read.
  attachedSkills(persona: Pick<PersonaDocument, "skillIds">) {
    return this.skills.readable(persona.skillIds);
  }

  // The persona the viewer may edit: what an AI improvement of it asks.
  editable(id: string) {
    return this.owned(id);
  }

  // The persona the viewer owns; 403 for a team one of someone else.
  private async owned(id: string) {
    const persona = await this.read(id);
    if (!ownedBy(persona, this.actor)) throw notOwner();
    return persona;
  }

  // The ids of the viewer's own personas bound to a project.
  async boundTo(projectId: string): Promise<string[]> {
    return (await this.boundToAll([projectId]))[0] ?? [];
  }

  // The same for several projects at once, for the loaders: one read.
  async boundToAll(projectIds: readonly string[]): Promise<string[][]> {
    const bound = await this.personas.findMany({
      filter: { ownerId: this.actor, projectIds: { $in: [...projectIds] } },
      sort: { updatedAt: -1, _id: -1 },
      limit: 500,
    });
    return projectIds.map((id) =>
      bound
        .filter((persona) => persona.projectIds.includes(id))
        .map((persona) => String(persona._id)),
    );
  }

  private async page(
    args: Page,
    options: Omit<
      Parameters<typeof this.personas.paginateByCursor>[0] & object,
      "limit" | "after"
    >,
  ) {
    try {
      const [page, total] = await Promise.all([
        this.personas.paginateByCursor({
          ...options,
          limit: args.first ?? 20,
          after: args.after,
        }),
        this.personas.count(options.filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }
}
