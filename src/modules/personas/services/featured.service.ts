import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { type FieldIssue, invalidInput } from "../../../shared/errors";
import type { PersonaDocument } from "../models";
import { notFound } from "../personas.errors";
import { isPersonaId } from "../personas.utils";

// What a featuring write requires of the persona at the moment it writes.
const stillTeam = { visibility: "team", deletedAt: null } as const;
// Passes of rank healing after a featuring (concurrent ones may undo each other).
const NORMALISE_PASSES = 5;

// The admin's featured catalogue, for one request: the resolver ran the admin
// guard first. The featuring is not the owner's edit: its writes are raw, so
// the version and `updatedAt` stay and an open edit form is not refused.
export class FeaturedService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("personas: an operation needs a viewer");
    return this.viewer.id;
  }

  private get personas() {
    return this.mongo.as(this.actor).db.personas;
  }

  // Features a TEAM persona last in the order, or unfeatures it. A persona that
  // is PRIVATE or deleted is `not-found`: an admin never learns it exists. The
  // write itself is conditional on the persona still being live and TEAM, so
  // an owner who made it PRIVATE since the read is not featured.
  async setFeatured(id: string, featured: boolean) {
    const persona = await this.team(id);
    if (persona.featured === featured) return persona;
    const last = await this.personas.findFirst(
      { featured: true, visibility: "team" },
      { sort: { featuredRank: -1 } },
    );
    const change = featured
      ? { featured: true, featuredRank: (last?.featuredRank ?? -1) + 1 }
      : { featured: false, featuredRank: null };
    const done = await this.personas.raw.updateOne(
      { _id: persona._id, ...stillTeam },
      { $set: change },
    );
    if (done.matchedCount === 0) throw notFound();
    await this.normaliseRanks();
    return this.team(id);
  }

  // `ids` first, then the featured ones it leaves out, in their order. All or
  // nothing: one id that is not featured, or repeated, refuses the call. The
  // ranks are written in one bulk write, each conditional on its persona still
  // being featured, live and TEAM.
  async reorderFeatured(ids: readonly string[]) {
    const featured = await this.featuredTeam();
    const known = new Map(featured.map((p) => [String(p._id), p]));
    const issues: FieldIssue[] = [];
    ids.forEach((id, index) => {
      const path = `ids.${index}`;
      if (!known.has(id)) {
        issues.push({ path, code: "personas.errors.not-found" });
      } else if (ids.indexOf(id) !== index) {
        issues.push({ path, code: "validation.errors.invalid" });
      }
    });
    if (issues.length > 0) throw invalidInput(issues);
    const listed = new Set(ids);
    const order = [
      ...ids.map((id) => known.get(id)),
      ...featured.filter((p) => !listed.has(String(p._id))),
    ].filter((p) => p !== undefined);
    await this.writeRanks(order);
    return this.featuredTeam();
  }

  // The live TEAM personas that are featured, in rank order.
  private featuredTeam() {
    return this.personas.findMany({
      filter: { featured: true, visibility: "team" },
      sort: { featuredRank: 1, _id: 1 },
    });
  }

  // Ranks 0..n-1 in the current order (ties by id), so a duplicate rank left
  // by two concurrent featurings heals. Each write is conditional on the rank
  // it read, so a stale pass never overwrites a newer one; the pass repeats
  // until a read finds nothing to change (a bounded few times).
  private async normaliseRanks() {
    for (let pass = 0; pass < NORMALISE_PASSES; pass += 1) {
      if ((await this.writeRanks(await this.featuredTeam())) === 0) return;
    }
  }

  private async writeRanks(order: readonly PersonaDocument[]) {
    const ops = order.flatMap((p, rank) =>
      p.featuredRank === rank
        ? []
        : [
            {
              updateOne: {
                filter: {
                  _id: p._id,
                  featured: true,
                  featuredRank: p.featuredRank,
                  ...stillTeam,
                },
                update: { $set: { featuredRank: rank } },
              },
            },
          ],
    );
    if (ops.length > 0) await this.personas.raw.bulkWrite(ops);
    return ops.length;
  }

  // A live TEAM persona, whoever owns it.
  private async team(id: string) {
    if (!isPersonaId(id)) throw notFound();
    const found = await this.personas.findById(id);
    if (found?.visibility !== "team") throw notFound();
    return found;
  }
}
