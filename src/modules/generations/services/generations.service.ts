import { InvalidCursorError, NotFoundError } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { type FieldIssue, invalidInput } from "../../../shared/errors";
import { cursorScopeOf, toConnection } from "../../../shared/pagination";
import type { DraftCreativity } from "../../personas";
import { maturePlayMode } from "../../personas/personas.errors";
import {
  invalidCursor,
  matureIntoPlainPersona,
  notFound,
  versionNotFound,
  versionsFull,
} from "../generations.errors";
import type { GenerationPersonas } from "../generations.integrity";
import {
  APPLY_CAPS,
  type ApplyField,
  detectKind,
  fitsField,
  requestIssues,
  TITLE_MAX,
  titleOf,
} from "../generations.rules";
import { listFilter } from "../generations.utils";
import {
  type GenerationDocument,
  type GenerationKind,
  MAX_VERSIONS,
} from "../models";
import type { GenerationWriter, Written } from "./generation-writer.service";
import type { TemplatesService } from "./templates.service";

export type GenerateInput = {
  request: string;
  personaId?: string | null | undefined;
  templateId?: string | null | undefined;
  kind?: GenerationKind | undefined;
  modelId?: string | null | undefined;
  creativity: DraftCreativity;
  mature?: boolean | null | undefined;
};

type Page = {
  first?: number | null | undefined;
  after?: string | null | undefined;
  search?: string | null | undefined;
};

// The member's generations, for one request: the resolver ran the guard first.
// A generation is its owner's alone: another member's is `not-found`. Each
// write of a text (the first, a regeneration, a refinement) is one model call
// counted as a message by the writer.
export class GenerationsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly writer: GenerationWriter,
    private readonly personas: GenerationPersonas,
    private readonly templates: Pick<TemplatesService, "get">,
    // Mode Play: mature generations are hidden and closed.
    private readonly play: boolean,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("generations: an operation needs a viewer");
    return this.viewer.id;
  }

  private get generations() {
    return this.mongo.as(this.actor).db.generations;
  }

  // The member's generations, most recently changed first, narrowed by a text
  // of the title or the request.
  async list(args: Page) {
    const filter = listFilter(this.actor, args.search, this.play);
    try {
      const [page, total] = await Promise.all([
        this.generations.paginateByCursor({
          filter,
          orderBy: "updatedAt",
          direction: "desc",
          scope: cursorScopeOf("generations", [
            this.actor,
            args.search?.trim().toLowerCase() ?? "",
            this.play ? "play" : "",
          ]),
          limit: args.first ?? 20,
          after: args.after,
        }),
        this.generations.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  async find(id: string): Promise<GenerationDocument> {
    if (!ObjectId.isValid(id)) throw notFound();
    const found = await this.generations.findById(id);
    if (!found || found.ownerId !== this.actor) throw notFound();
    if (this.play && found.mature) throw maturePlayMode();
    return found;
  }

  // A new generation: the request, written once with the persona and template
  // it names. The mature switch defaults to the persona's.
  async generate(input: GenerateInput): Promise<GenerationDocument> {
    const issues = requestIssues({ request: input.request });
    if (issues.length > 0) throw invalidInput(issues);
    const request = input.request.trim();
    const persona = input.personaId
      ? await this.personas.read(input.personaId)
      : null;
    const template = input.templateId
      ? await this.templates.get(input.templateId)
      : null;
    const kind = input.kind ?? template?.kind ?? detectKind(request);
    const mature = input.mature ?? persona?.mature ?? false;
    const written = await this.writer.write({
      kind,
      mature,
      creativity: input.creativity,
      modelId: input.modelId ?? null,
      request,
      persona,
    });
    return this.generations.create({
      ownerId: this.actor,
      title: titleOf(request),
      request,
      personaId: persona?._id ?? null,
      templateId: template?._id ?? null,
      kind,
      modelId: written.modelId,
      creativity: input.creativity,
      mature,
      versions: [this.versionOf(written, null)],
    });
  }

  // Writes the same request again: a new version beside the others.
  async regenerate(id: string, creativity?: DraftCreativity | undefined) {
    const found = await this.find(id);
    this.requireRoom(found);
    const written = await this.writeFor(found, {
      creativity: creativity ?? found.creativity,
    });
    return this.append(found, written, null, creativity);
  }

  // Rewrites the latest version following an instruction: a new version.
  async refine(id: string, instruction: string, creativity?: DraftCreativity) {
    const issues = requestIssues({ instruction });
    if (issues.length > 0) throw invalidInput(issues);
    const found = await this.find(id);
    this.requireRoom(found);
    const last = found.versions.at(-1);
    const written = await this.writeFor(found, {
      creativity: creativity ?? found.creativity,
      base: last?.text ?? "",
      instruction: instruction.trim(),
    });
    return this.append(found, written, instruction.trim(), creativity);
  }

  async rename(id: string, title: string) {
    const trimmed = title.trim();
    const issues: FieldIssue[] = [];
    if (trimmed === "") {
      issues.push({ path: "title", code: "validation.errors.required" });
    } else if (trimmed.length > TITLE_MAX) {
      issues.push({
        path: "title",
        code: "validation.errors.too-long",
        params: { max: TITLE_MAX },
      });
    }
    if (issues.length > 0) throw invalidInput(issues);
    await this.find(id);
    return this.save(id, { title: trimmed });
  }

  // Deletes softly: the generation leaves the history.
  async remove(id: string): Promise<string> {
    await this.find(id);
    try {
      await this.generations.delete(id);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
    return id;
  }

  // Sets one persona field to the text of a version. The persona is the
  // generation's own, or the one named; the personas' rules hold (a persona
  // that is not the member's is refused, a text too long for the field too).
  // An image prompt is for copying only.
  async apply(input: {
    id: string;
    versionIndex: number;
    field: ApplyField;
    personaId?: string | null | undefined;
  }) {
    const found = await this.find(input.id);
    const version = found.versions[input.versionIndex];
    if (!version) throw versionNotFound();
    const target =
      input.personaId ?? (found.personaId && String(found.personaId));
    const issues: FieldIssue[] = [];
    if (found.kind === "image-prompt") {
      issues.push({ path: "generationId", code: "validation.errors.invalid" });
    }
    if (!target) {
      issues.push({ path: "personaId", code: "validation.errors.required" });
    }
    if (!fitsField(version.text, input.field)) {
      issues.push({
        path: "field",
        code: "validation.errors.too-long",
        params: { max: APPLY_CAPS[input.field] },
      });
    }
    if (issues.length > 0 || !target) throw invalidInput(issues);
    if (found.mature && !(await this.personas.read(target)).mature)
      throw matureIntoPlainPersona();
    return this.personas.apply(target, input.field, version.text);
  }

  private requireRoom(found: GenerationDocument) {
    if (found.versions.length >= MAX_VERSIONS) throw versionsFull();
  }

  // The persona the generation was written with, when the member can still
  // read it: a persona deleted or unshared since is left out.
  private async writeFor(
    found: GenerationDocument,
    change: {
      creativity: DraftCreativity;
      base?: string;
      instruction?: string;
    },
  ): Promise<Written> {
    const persona = found.personaId
      ? await this.personas.readOrNull(String(found.personaId))
      : null;
    return this.writer.write({
      kind: found.kind,
      mature: found.mature,
      creativity: change.creativity,
      modelId: found.modelId,
      reuse: true,
      request: found.request,
      persona,
      base: change.base,
      instruction: change.instruction,
    });
  }

  private versionOf(written: Written, instruction: string | null) {
    return {
      text: written.text,
      translation: written.translation,
      instruction,
      createdAt: this.now(),
      usage: written.usage,
    };
  }

  // The new version is pushed atomically, so two regenerations at once keep
  // both; the push is refused once the versions are full.
  private async append(
    found: GenerationDocument,
    written: Written,
    instruction: string | null,
    creativity?: DraftCreativity | undefined,
  ) {
    const done = await this.generations.raw.findOneAndUpdate(
      {
        _id: found._id,
        ownerId: this.actor,
        deletedAt: null,
        [`versions.${MAX_VERSIONS - 1}`]: { $exists: false },
      },
      {
        $push: { versions: this.versionOf(written, instruction) },
        $set: { updatedAt: this.now(), ...(creativity && { creativity }) },
      },
      { returnDocument: "after" },
    );
    if (done === null) {
      await this.find(String(found._id));
      throw versionsFull();
    }
    return done as GenerationDocument;
  }

  private async save(
    id: string,
    patch: Partial<
      Pick<GenerationDocument, "title" | "versions" | "creativity">
    >,
  ) {
    try {
      return await this.generations.update(id, patch);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }
}
