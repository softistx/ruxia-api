import { NotFoundError, OptimisticLockError } from "@softistx/mongo";
import { searchFilter } from "@softistx/mongo/search";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type {
  CreateMessageTemplateInput,
  MessageTemplateScope,
  RenderValueInput,
  UpdateMessageTemplateInput,
} from "../../generated/graphql/resolvers";
import { invalidInput } from "../../shared/errors";
import { anySexualMinorContent } from "../../shared/minors";
import {
  minorContent,
  notFound,
  notOwner,
  versionConflict,
} from "./templates.errors";
import type { MessageTemplateDocument } from "./templates.model";
import {
  createIssues,
  fill,
  renderIssues,
  updateIssues,
  variablesOf,
} from "./templates.rules";
import {
  createDoc,
  isTemplateId,
  ownedBy,
  readableBy,
  textsOf,
  updatePatch,
} from "./templates.utils";

const LIST_LIMIT = 200;
const SEARCH_LIMIT = 100;

// The message templates, for one request: the resolver ran the member guard
// first. A member reads their own and the team's, changes their own only;
// another member's PRIVATE template is `not-found`, whatever the role.
export class MessageTemplatesService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("templates: an operation needs a viewer");
    return this.viewer.id;
  }

  private get templates() {
    return this.mongo.as(this.actor).db.messageTemplates;
  }

  // The templates the viewer may read, most recently changed first, at most
  // 200: their own (MINE), the team's including their own (TEAM), or both
  // (ALL). `search` keeps those whose name or body holds the text.
  list(
    scope: MessageTemplateScope = "ALL",
    search?: string | null,
  ): Promise<MessageTemplateDocument[]> {
    const mine = { ownerId: this.actor };
    const team = { visibility: "team" as const };
    const readable =
      scope === "MINE" ? mine : scope === "TEAM" ? team : { $or: [mine, team] };
    const text = search?.trim().slice(0, SEARCH_LIMIT) ?? "";
    // Every typed word anywhere in the name or body.
    const found = searchFilter(text, { field: ["name", "body"], mode: "raw" });
    const filter = Object.keys(found).length
      ? { $and: [readable, found] }
      : readable;
    return this.templates.findMany({
      filter,
      sort: { updatedAt: -1, _id: -1 },
      limit: LIST_LIMIT,
    });
  }

  // A template the viewer may read; anything else is 404.
  async find(id: string): Promise<MessageTemplateDocument> {
    if (!isTemplateId(id)) throw notFound();
    const found = await this.templates.findById(id);
    if (!found || !readableBy(found, this.actor)) throw notFound();
    return found;
  }

  async create(
    input: CreateMessageTemplateInput,
  ): Promise<MessageTemplateDocument> {
    const issues = createIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    if (anySexualMinorContent(textsOf(input))) throw minorContent();
    return this.templates.create({
      ...createDoc(input),
      ownerId: this.actor,
    });
  }

  // Changes what the input names of the member's own template. The `version`
  // names the one the client read: another write since is a conflict.
  async update(
    id: string,
    input: UpdateMessageTemplateInput,
  ): Promise<MessageTemplateDocument> {
    await this.owned(id);
    const issues = updateIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    if (anySexualMinorContent(textsOf(input))) throw minorContent();
    try {
      return await this.templates.update(id, {
        ...updatePatch(input),
        ...(typeof input.version === "number" && { version: input.version }),
      });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // Soft delete.
  async delete(id: string): Promise<string> {
    await this.owned(id);
    try {
      await this.templates.delete(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
    return id;
  }

  // The body of a template the viewer may read, filled with the values. A
  // variable with no value is refused (`validation.errors.required` on
  // `values.<name>`), a name given twice is `invalid`; a value that names no
  // variable is ignored. Nothing is stored.
  async render(
    id: string,
    values: readonly RenderValueInput[],
  ): Promise<string> {
    const template = await this.find(id);
    const issues = renderIssues(variablesOf(template.body), values);
    if (issues.length > 0) throw invalidInput(issues);
    return fill(
      template.body,
      new Map(values.map(({ name, value }) => [name, value])),
    );
  }

  private async owned(id: string): Promise<MessageTemplateDocument> {
    const template = await this.find(id);
    if (!ownedBy(template, this.actor)) throw notOwner();
    return template;
  }
}
