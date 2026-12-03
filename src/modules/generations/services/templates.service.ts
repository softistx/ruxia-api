import { NotFoundError } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { type FieldIssue, invalidInput } from "../../../shared/errors";
import { templateNotFound, templatesFull } from "../generations.errors";
import type { GenerationChecks } from "../generations.integrity";
import { templateView } from "../generations.utils";
import {
  type GenerationKind,
  type GenerationTemplateDocument,
  MAX_TEMPLATES,
} from "../models";

export type TemplateInput = {
  label: string;
  prompt: string;
  kind: GenerationKind;
};

// The templates of the studio, for one request: the provided ones (seeded by a
// migration) and the member's own. A member reads both, changes their own only.
export class TemplatesService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly checks: Pick<GenerationChecks, "requireNoMinorContent">,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("generations: an operation needs a viewer");
    return this.viewer;
  }

  private get templates() {
    return this.mongo.as(this.actor.id).db.generationTemplates;
  }

  // The provided templates first (in the order they were seeded), then the
  // member's own, newest first; read in the member's language.
  async list() {
    const found = await this.templates.findMany({
      filter: { $or: [{ ownerId: null }, { ownerId: this.actor.id }] },
      sort: { createdAt: 1, _id: 1 },
    });
    const own = found.filter((t) => t.ownerId !== null).reverse();
    return [...found.filter((t) => t.ownerId === null), ...own].map((t) =>
      templateView(t, this.actor.locale),
    );
  }

  // A template the member may use: a provided one or their own.
  async get(id: string): Promise<GenerationTemplateDocument> {
    if (!ObjectId.isValid(id)) throw templateNotFound();
    const found = await this.templates.findById(id);
    if (!found || (found.ownerId !== null && found.ownerId !== this.actor.id)) {
      throw templateNotFound();
    }
    return found;
  }

  async create(input: TemplateInput) {
    const issues: FieldIssue[] = [];
    const label = input.label.trim();
    const prompt = input.prompt.trim();
    if (label === "")
      issues.push({ path: "label", code: "validation.errors.required" });
    if (prompt === "")
      issues.push({ path: "prompt", code: "validation.errors.required" });
    if (issues.length > 0) throw invalidInput(issues);
    this.checks.requireNoMinorContent([label, prompt]);
    const owned = await this.templates.count({ ownerId: this.actor.id });
    // A soft cap: the count and the create are two steps, so two requests at
    // once may leave a member one or two over it.
    if (owned >= MAX_TEMPLATES) throw templatesFull();
    const created = await this.templates.create({
      ownerId: this.actor.id,
      slug: null,
      kind: input.kind,
      labels: { fr: label, en: label },
      prompts: { fr: prompt, en: prompt },
    });
    return templateView(created, this.actor.locale);
  }

  // Deletes a template of the member's own; a provided one, another member's
  // or an unknown id is `template-not-found`.
  async remove(id: string): Promise<string> {
    const found = await this.get(id);
    if (found.ownerId === null) throw templateNotFound();
    try {
      await this.templates.delete(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw templateNotFound();
      throw error;
    }
    return id;
  }
}
