import { NotFoundError, OptimisticLockError } from "@softistx/mongo";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type {
  StudioDraftField,
  StudioDraftKind,
  UpdateStudioDraftInput,
} from "../../generated/graphql/resolvers";
import { invalidInput } from "../../shared/errors";
import { anySexualMinorContent } from "../../shared/minors";
import { minorContent, notFound, versionConflict } from "./studio.errors";
import type { StudioGenerator } from "./studio.generator";
import type { StudioTargets } from "./studio.integrity";
import type { StudioDraftDocument } from "./studio.model";
import {
  BRIEF_MAX,
  fieldIssues,
  fieldNames,
  missingFields,
} from "./studio.rules";
import {
  editedFields,
  fieldKey,
  isDraftId,
  keptFields,
  mergedFields,
  storedKind,
  textsOf,
} from "./studio.utils";

const LIST_LIMIT = 200;

// The Studio's drafts, for one request: the resolver ran the member guard
// first. A draft is the member's own: another member's is `not-found`.
export class StudioService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
    private readonly generator: Pick<StudioGenerator, "generate">,
    private readonly targets: StudioTargets,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("studio: an operation needs a viewer");
    return this.viewer.id;
  }

  private get drafts() {
    return this.mongo.as(this.actor).db.studioDrafts;
  }

  // The member's drafts, most recently changed first, at most 200.
  list(kind?: StudioDraftKind | null): Promise<StudioDraftDocument[]> {
    return this.drafts.findMany({
      filter: {
        ownerId: this.actor,
        ...(kind ? { kind: storedKind(kind) } : {}),
      },
      sort: { updatedAt: -1, _id: -1 },
      limit: LIST_LIMIT,
    });
  }

  // A draft the viewer owns; anything else is 404.
  async find(id: string): Promise<StudioDraftDocument> {
    if (!isDraftId(id)) throw notFound();
    const found = await this.drafts.findFirst({
      _id: id,
      ownerId: this.actor,
    });
    if (!found) throw notFound();
    return found;
  }

  // Drafts a new item of `kind` from a brief, with the model.
  async create(
    kind: StudioDraftKind,
    brief: string,
  ): Promise<StudioDraftDocument> {
    const text = this.checkedBrief(brief);
    const stored = storedKind(kind);
    const fields = await this.generator.generate({ kind: stored, brief: text });
    return this.drafts.create({
      ownerId: this.actor,
      kind: stored,
      brief: text,
      fields: keptFields(stored, fields),
    });
  }

  // Writes the draft again: every field, or only `field`. `instruction` says
  // what to change. The brief stays; the other fields stay as the member left
  // them when `field` is given.
  async regenerate(
    id: string,
    field?: StudioDraftField | null,
    instruction?: string | null,
  ): Promise<StudioDraftDocument> {
    const draft = await this.find(id);
    const only = field ? fieldKey(field) : undefined;
    if (only !== undefined && !fieldNames(draft.kind).includes(only)) {
      throw invalidInput([
        { path: "field", code: "validation.errors.invalid" },
      ]);
    }
    const generated = await this.generator.generate({
      kind: draft.kind,
      brief: draft.brief,
      base: draft.fields,
      ...(instruction?.trim() ? { instruction: instruction.trim() } : {}),
      ...(only !== undefined ? { field: only } : {}),
    });
    const next =
      only === undefined
        ? generated
        : { ...draft.fields, [only]: generated[only] ?? "" };
    return this.write(draft, { fields: keptFields(draft.kind, next) });
  }

  // Edits the brief or some fields of the member's draft. `version` names the
  // one the client read: another write since is a conflict.
  async update(
    id: string,
    input: UpdateStudioDraftInput,
  ): Promise<StudioDraftDocument> {
    const draft = await this.find(id);
    const edited = editedFields(input.fields ?? {});
    const issues = fieldIssues(draft.kind, edited);
    if (typeof input.brief === "string" && input.brief.trim() === "") {
      issues.push({ path: "brief", code: "validation.errors.required" });
    }
    if (issues.length > 0) throw invalidInput(issues);
    if (anySexualMinorContent(textsOf(input.brief, edited)))
      throw minorContent();
    return this.write(
      draft,
      {
        ...(typeof input.brief === "string" && { brief: input.brief.trim() }),
        fields: mergedFields(draft.fields, edited),
      },
      input.version,
    );
  }

  async delete(id: string): Promise<string> {
    const draft = await this.find(id);
    try {
      await this.drafts.delete(draft._id);
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
    return id;
  }

  // Creates the real assistant, skill or template from the draft, then
  // removes the draft. Refused as `required` on `fields.<name>` while a
  // required text is blank; the target's own checks apply (minor content,
  // limits). Answers what was created.
  async save(
    id: string,
  ): Promise<{ kind: StudioDraftDocument["kind"]; id: string }> {
    const draft = await this.find(id);
    const missing = missingFields(draft.kind, draft.fields);
    if (missing.length > 0) throw invalidInput(missing);
    const created = await this.targets.create(draft.kind, draft.fields);
    await this.drafts.delete(draft._id).catch((error: unknown) => {
      if (!(error instanceof NotFoundError)) throw error;
    });
    return { kind: draft.kind, id: created };
  }

  private checkedBrief(brief: string): string {
    const text = brief.trim();
    if (text === "" || text.length > BRIEF_MAX) {
      throw invalidInput([
        {
          path: "brief",
          code:
            text === ""
              ? "validation.errors.required"
              : "validation.errors.invalid",
        },
      ]);
    }
    return text;
  }

  private async write(
    draft: StudioDraftDocument,
    patch: { brief?: string; fields?: Record<string, string> },
    version?: number | null,
  ): Promise<StudioDraftDocument> {
    try {
      return await this.drafts.update(draft._id, {
        ...patch,
        ...(typeof version === "number" && { version }),
      });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }
}
