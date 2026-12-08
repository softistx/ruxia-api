import {
  ConflictError,
  InvalidCursorError,
  isObjectIdString,
  NotFoundError,
} from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import { isSuperAdmin } from "../../../auth/access";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type {
  ConversationFilter,
  StartConversationInput,
} from "../../../generated/graphql/resolvers";
import { cursorScopeOf, toConnection } from "../../../shared/pagination";
import type { RestoreWindow } from "../../../shared/retention";
import { isDuplicateKey } from "../../../shared/retry";
import { type PersonaDocument, storedType } from "../../personas";
import {
  invalidCursor,
  modelUnavailable,
  notACompanion,
  notFound,
  restoreExpired,
  runInProgress,
} from "../conversations.errors";
import type {
  ConversationModels,
  ConversationPersonas,
  ConversationProjectLookup,
} from "../conversations.integrity";
import { pinnedFirst, unreadFilter } from "../conversations.list.utils";
import {
  isPersonaMissing,
  requireDeletable,
  screenedScene,
} from "../conversations.utils";
import {
  deleteConversationWrite,
  restoreConversationWrite,
} from "../conversations.writes.utils";
import type { ConversationDocument } from "../models";
import type { IdleService } from "./idle.service";

type Page = {
  first?: number | null | undefined;
  after?: string | null | undefined;
  filter?: ConversationFilter | null | undefined;
  // What a search matched (its ids) and the words it was made of, for the
  // cursor: the search service gives them, a plain list leaves them out.
  only?: readonly ObjectId[];
  searched?: string;
};

// The conversations, for one request: the resolver ran the guard first (a
// member). A conversation is its owner's alone: another member gets
// `not-found`, and so does the admin.
export class ConversationsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly models: ConversationModels,
    private readonly personas: ConversationPersonas,
    private readonly projects: ConversationProjectLookup,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
    private readonly idle: Pick<IdleService, "require">,
    // How long a deleted conversation can be restored (the purge delay).
    private readonly restoreWindowMs: RestoreWindow,
  ) {}

  // The acting account: reached only past the guards.
  private get actor() {
    if (!this.viewer) {
      throw new Error("conversations: an operation needs a viewer");
    }
    return this.viewer.id;
  }

  // Companion threads are the super admin's alone: for anyone else they are
  // not there (never listed, never found).
  private get companionsOpen() {
    return isSuperAdmin(this.viewer);
  }

  private get conversations() {
    return this.mongo.as(this.actor).db.conversations;
  }

  // Starts an empty conversation with a persona the member may read, on the
  // asked model or the persona's default; its name and avatar are kept.
  // A companion has one thread per member: starting one opens that thread
  // (the asked model and scenario only apply when it is created).
  async start(input: StartConversationInput): Promise<ConversationDocument> {
    const persona = await this.personas.find(input.personaId);
    if (persona.type === "companion") return this.thread(persona, input);
    return this.create(persona, input, null);
  }

  // The member's one conversation with a companion, created with the persona's
  // greeting when there is none (the greeting is the persona's own: the first
  // run opens with it, and `Persona.greetingShown` shows it before). 409
  // `conversations.errors.not-a-companion` for an assistant.
  async open(personaId: string): Promise<ConversationDocument> {
    const persona = await this.personas.find(personaId);
    if (persona.type !== "companion") throw notACompanion();
    return this.thread(persona, {});
  }

  // Finds the member's active thread with the companion, else creates it. Two
  // opens at once: the unique index lets one create, the other reads it.
  private async thread(
    persona: PersonaDocument,
    input: Pick<StartConversationInput, "modelId" | "scenario">,
  ): Promise<ConversationDocument> {
    const existing = await this.activeThread(persona._id);
    if (existing) return existing;
    try {
      return await this.create(persona, input, "active");
    } catch (error) {
      if (!isDuplicateKey(error) && !(error instanceof ConflictError)) {
        throw error;
      }
      const raced = await this.activeThread(persona._id);
      if (!raced) throw error;
      return raced;
    }
  }

  private activeThread(personaId: PersonaDocument["_id"]) {
    return this.conversations.findFirst({
      ownerId: this.actor,
      personaId,
      companion: "active",
    });
  }

  private async create(
    persona: PersonaDocument,
    input: Pick<StartConversationInput, "modelId" | "scenario">,
    companion: "active" | null,
  ) {
    const modelId = input.modelId ?? persona.defaultModelId;
    await this.requireModel(modelId);
    return this.conversations.create({
      ownerId: this.actor,
      personaId: persona._id,
      personaSnapshot: { name: persona.name, avatarKey: persona.avatarKey },
      modelId,
      lastMessageAt: this.now(),
      lastReadAt: this.now(),
      scenario: screenedScene(input.scenario),
      companion,
    });
  }

  // One of the member's conversations; anything else is 404.
  async find(id: string): Promise<ConversationDocument> {
    if (!isObjectIdString(id)) throw notFound();
    const found = await this.conversations.findById(id);
    if (!found || found.ownerId !== this.actor) throw notFound();
    if (found.companion != null && !this.companionsOpen) throw notFound();
    return found;
  }

  // The member's conversations, last written first; an assistant's empty ones
  // (nothing said yet) are left out, a companion's thread is listed empty (it
  // shows the greeting). With `filter.deleted`, the trash instead: the ones
  // deleted within the team's purge delay, the latest deletion first.
  async list(args: Page) {
    const personaId = args.filter?.personaId ?? undefined;
    const projectId = args.filter?.projectId ?? undefined;
    if (
      (personaId !== undefined && !isObjectIdString(personaId)) ||
      (projectId !== undefined && !isObjectIdString(projectId))
    ) {
      return toConnection(args.after, { items: [], nextCursor: null }, 0);
    }
    const personaType = args.filter?.personaType ?? undefined;
    const ofType =
      personaType === undefined ? null : await this.personasOfType(personaType);
    const trash = args.filter?.deleted === true;
    const unreadOnly = !trash && args.filter?.unreadOnly === true;
    const filter = {
      ownerId: this.actor,
      $or: [{ activeLeafId: { $ne: null } }, { companion: "active" as const }],
      // A companion's older threads (kept by the migration) are unlisted.
      // (Anyone but the super admin sees no companion thread at all.)
      companion: this.companionsOpen ? { $ne: "retired" as const } : null,
      ...(trash && {
        deletedAt: {
          $gte: new Date(this.now().getTime() - (await this.restoreWindowMs())),
        },
        purgingAt: null,
      }),
      ...(personaId !== undefined && { personaId }),
      ...(projectId !== undefined && { projectId }),
      ...(ofType !== null && { $and: [{ personaId: { $in: ofType } }] }),
      ...(args.only !== undefined && { _id: { $in: [...args.only] } }),
      ...(unreadOnly && unreadFilter),
    };
    try {
      const [page, total] = await Promise.all([
        this.page(args, filter, trash, [
          this.actor,
          personaId ?? null,
          ...(personaType === undefined ? [] : [`type:${personaType}`]),
          ...(projectId === undefined ? [] : [`project:${projectId}`]),
          ...(trash ? ["deleted"] : []),
          ...(unreadOnly ? ["unread"] : []),
          ...(args.searched === undefined ? [] : [args.searched]),
        ]),
        this.conversations.count(filter, { withDeleted: trash }),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // The ids of the personas of that type the member held a conversation with
  // (a deleted persona's too): what `filter.personaType` narrows the list to.
  private async personasOfType(type: "ASSISTANT" | "COMPANION") {
    const held = await this.conversations.raw.distinct("personaId", {
      ownerId: this.actor,
    });
    if (held.length === 0) return [];
    const found = await this.mongo.as(this.actor).db.personas.findMany({
      filter: { _id: { $in: held }, type: storedType(type) },
      withDeleted: true,
      projection: { _id: 1 },
    });
    return found.map((persona) => persona._id);
  }

  // One page: the trash by deletion time, the live list pinned first, then by
  // `lastMessageAt` (a cursor of one segment is refused in the other by its
  // scope).
  private page(
    args: Page,
    filter: Record<string, unknown>,
    trash: boolean,
    scopeParts: readonly unknown[],
  ) {
    const limit = args.first ?? 20;
    const read = (
      where: Record<string, unknown>,
      orderBy: "deletedAt" | "lastMessageAt",
      after: string | null | undefined,
      size: number,
      scope: string,
    ) =>
      this.conversations.paginateByCursor({
        filter: { ...filter, ...where },
        orderBy,
        direction: "desc",
        withDeleted: trash,
        limit: size,
        after,
        scope: cursorScopeOf("conversations", [...scopeParts, scope]),
      });
    if (trash) return read({}, "deletedAt", args.after, limit, "trash");
    return pinnedFirst(args.after, limit, (segment, cursor, size) =>
      read(
        segment === "pinned" ? { pinned: true } : { pinned: { $ne: true } },
        "lastMessageAt",
        cursor,
        size,
        segment,
      ),
    );
  }

  // Soft-deletes the conversation, refused while an answer is being written
  // (stop it first). Restorable for the team's purge delay (30 days by default).
  async delete(id: string) {
    const conversation = await this.find(id);
    await requireDeletable(conversation, () => this.personaOf(conversation));
    await this.idle.require(conversation);
    const { filter, update } = deleteConversationWrite({
      conversationId: conversation._id,
      actor: this.actor,
      at: this.now(),
    });
    const done = await this.conversations.raw.updateOne(filter, update);
    if (done.matchedCount === 0) throw runInProgress();
    return this.conversations.getById(conversation._id, { withDeleted: true });
  }

  // Brings a deleted conversation back, within the purge delay of its deletion; a
  // live one is returned as it is. One conditional write: a conversation the
  // purge has taken, or past the window, is `restore-expired`, and one that is
  // gone is `not-found`.
  async restore(id: string) {
    const found = await this.deleted(id);
    if (found.deletedAt === null) return found;
    const { filter, update } = restoreConversationWrite({
      conversationId: found._id,
      actor: this.actor,
      since: new Date(this.now().getTime() - (await this.restoreWindowMs())),
      at: this.now(),
    });
    const done = await this.conversations.raw.updateOne(filter, update);
    if (done.matchedCount === 0) {
      await this.deleted(id);
      throw restoreExpired();
    }
    return this.conversations.getById(found._id);
  }

  // One of the member's conversations, deleted or not; not-found otherwise.
  private async deleted(id: string) {
    const found = isObjectIdString(id)
      ? await this.conversations.findById(id, { withDeleted: true })
      : undefined;
    if (!found || found.ownerId !== this.actor) throw notFound();
    return found;
  }

  // The model the next message goes to: enabled, as at the start.
  async setModel(id: string, modelId: string) {
    const conversation = await this.find(id);
    await this.requireModel(modelId);
    try {
      return await this.conversations.update(conversation._id, { modelId });
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // Puts the conversation in one of the member's live projects, or out of its
  // project with null.
  async setProject(id: string, projectId: string | null) {
    const conversation = await this.find(id);
    if (projectId !== null) await this.projects.require(projectId);
    try {
      return await this.conversations.update(conversation._id, { projectId });
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // Sets the conversation's own scenario (trimmed; macros allowed), or clears it
  // with null or a blank text so the persona's applies again. The persona is
  // never touched.
  async setScenario(id: string, scenario: string | null) {
    const conversation = await this.find(id);
    try {
      return await this.conversations.update(conversation._id, {
        scenario: screenedScene(scenario),
      });
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // The persona a conversation was started with, while the viewer may still
  // read it (a deleted one too); null once it is someone else's PRIVATE one.
  async personaOf(conversation: ConversationDocument) {
    try {
      return await this.personas.findIncludingDeleted(
        String(conversation.personaId),
      );
    } catch (error) {
      if (isPersonaMissing(error)) return null;
      throw error;
    }
  }

  // What the conversation shows of the persona it started with: the name
  // always, the avatar snapshot closed (null) once the persona is mature and
  // sealed to the viewer, the same seal `Persona` applies.
  async snapshotShown(conversation: ConversationDocument) {
    const { name, avatarKey } = conversation.personaSnapshot;
    if (avatarKey === null) return { name, avatarKey };
    const persona = await this.personaOf(conversation);
    // A persona the viewer can no longer read cannot be judged: closed too.
    const sealed = persona === null || (await this.personas.sealed(persona));
    return { name, avatarKey: sealed ? null : avatarKey };
  }

  private async requireModel(id: string) {
    if (!(await this.models.enabled(id))) throw modelUnavailable();
  }
}
