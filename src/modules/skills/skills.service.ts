import { NotFoundError, OptimisticLockError } from "@softistx/mongo";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type {
  CreateSkillInput,
  SkillScope,
  UpdateSkillInput,
} from "../../generated/graphql/resolvers";
import { invalidInput } from "../../shared/errors";
import { anySexualMinorContent } from "../../shared/minors";
import {
  minorContent,
  notFound,
  notOwner,
  versionConflict,
} from "./skills.errors";
import type { PersonaSkills } from "./skills.integrity";
import type { SkillDocument } from "./skills.model";
import { createIssues, updateIssues } from "./skills.rules";
import {
  createDoc,
  isSkillId,
  ownedBy,
  readableBy,
  textsOf,
  updatePatch,
} from "./skills.utils";

const LIST_LIMIT = 200;

// The skills, for one request: the resolver ran the member guard first. A
// member reads their own and the team's, changes their own only; another
// member's PRIVATE skill is `not-found`, whatever the role.
export class SkillsService implements PersonaSkills {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("skills: an operation needs a viewer");
    return this.viewer.id;
  }

  private get skills() {
    return this.mongo.as(this.actor).db.skills;
  }

  // The skills the viewer may read, most recently changed first, at most 200:
  // their own (MINE), the team's including their own (TEAM), or both (ALL).
  list(scope: SkillScope = "ALL"): Promise<SkillDocument[]> {
    const mine = { ownerId: this.actor };
    const team = { visibility: "team" as const };
    const filter =
      scope === "MINE" ? mine : scope === "TEAM" ? team : { $or: [mine, team] };
    return this.skills.findMany({
      filter,
      sort: { updatedAt: -1, _id: -1 },
      limit: LIST_LIMIT,
    });
  }

  // A skill the viewer may read; anything else is 404.
  async find(id: string): Promise<SkillDocument> {
    if (!isSkillId(id)) throw notFound();
    const found = await this.skills.findById(id);
    if (!found || !readableBy(found, this.actor)) throw notFound();
    return found;
  }

  // The readable skills among the ids, in the order given; the unreadable,
  // deleted and unknown ones are left out.
  async readable(ids: readonly string[]): Promise<SkillDocument[]> {
    const valid = [...new Set(ids)].filter(isSkillId);
    if (valid.length === 0) return [];
    const found = await this.skills.findMany({
      filter: { _id: { $in: valid } },
      limit: valid.length,
    });
    const byId = new Map(found.map((skill) => [String(skill._id), skill]));
    return valid
      .map((id) => byId.get(id))
      .filter(
        (skill): skill is SkillDocument =>
          skill !== undefined && readableBy(skill, this.actor),
      );
  }

  async usable(ids: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set((await this.readable(ids)).map((s) => String(s._id)));
  }

  async create(input: CreateSkillInput): Promise<SkillDocument> {
    const issues = createIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    if (anySexualMinorContent(textsOf(input))) throw minorContent();
    return this.skills.create({ ...createDoc(input), ownerId: this.actor });
  }

  // Changes what the input names of the member's own skill. The `version`
  // names the one the client read: another write since is a conflict.
  async update(id: string, input: UpdateSkillInput): Promise<SkillDocument> {
    await this.owned(id);
    const issues = updateIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    if (anySexualMinorContent(textsOf(input))) throw minorContent();
    try {
      return await this.skills.update(id, {
        ...updatePatch(input),
        ...(typeof input.version === "number" && { version: input.version }),
      });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }

  // Soft delete: assistants that still name it skip it, as it is no longer
  // readable.
  async delete(id: string): Promise<string> {
    await this.owned(id);
    try {
      await this.skills.delete(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
    return id;
  }

  private async owned(id: string): Promise<SkillDocument> {
    const skill = await this.find(id);
    if (!ownedBy(skill, this.actor)) throw notOwner();
    return skill;
  }
}
