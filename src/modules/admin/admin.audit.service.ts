import { InvalidCursorError } from "@softistx/mongo";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import { toConnection } from "../../shared/pagination";
import { invalidCursor } from "./admin.errors";
import type { AuditMembers } from "./admin.integrity";
import type { AuditEntryDocument, AuditEntryView } from "./admin.model";

// The audit log of the administrators' actions (docs/spec.md, section 4.15),
// for one request: the resolver ran the admin guard first. Append only.
export class AuditService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly members: AuditMembers,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("admin: an operation needs a viewer");
    return this.viewer.id;
  }

  // Writes one entry: the signed-in administrator, the mutation, its target.
  async record(action: string, targetId: string | null) {
    await this.mongo.as(this.actor).db.auditLog.create({
      actorId: this.actor,
      action,
      targetId,
    });
  }

  // A page of entries, the latest first, each with its actor's name.
  async list(args: {
    first?: number | null | undefined;
    after?: string | null | undefined;
  }) {
    const log = this.mongo.as(this.actor).db.auditLog;
    try {
      const [page, total] = await Promise.all([
        log.paginateByCursor({
          orderBy: "createdAt",
          direction: "desc",
          limit: args.first ?? 20,
          after: args.after,
          scope: "audit-log",
        }),
        log.count(),
      ]);
      const names = await this.members.namesOf([
        ...new Set(page.items.map((entry) => entry.actorId)),
      ]);
      const nameOf = new Map(names.map(({ id, name }) => [id, name]));
      return toConnection(
        args.after,
        {
          ...page,
          items: page.items.map(
            (entry: AuditEntryDocument): AuditEntryView => ({
              ...entry,
              actorName: nameOf.get(entry.actorId) ?? "",
            }),
          ),
        },
        total,
      );
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }
}
