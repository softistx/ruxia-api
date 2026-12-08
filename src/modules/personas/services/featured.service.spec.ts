import { beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp, signedInAccount } from "~/auth";
import { sessionViewer } from "~/execute";
import { avatarMaturityOf, maturityOf } from "~/maturity";
import { mcpServiceOf, noMcpConnector } from "~/mcp";
import { makePersona } from "~/personas";
import type { Viewer } from "../../../auth/viewer";
import { appMongo } from "../../../config/db";
import { PersonaConversationsService } from "../../conversations";
import { ModelsService, noStatuses } from "../../models";
import { ProjectsService } from "../../projects";
import { SkillsService } from "../../skills";
import { AvatarsService } from "./avatars.service";
import { NicknamesService } from "./nicknames.service";
import { PersonasService } from "./personas.service";

const kit = authApp();
const projectsOf = (viewer: Viewer | null) =>
  new ProjectsService(
    appMongo,
    viewer,
    () => new Date(),
    async () => 0,
  );
const avatars = new AvatarsService(appMongo, avatarMaturityOf());
const models = new ModelsService(appMongo, noStatuses, () => {});
const model = "claude-sonnet-5-5";
beforeAll(() => appMongo.db.personas.raw.deleteMany({}));

async function member(
  options: {
    role?: "admin" | "member";
    name?: string;
    defaultModelId?: string;
  } = {},
) {
  const account = await signedInAccount(kit, options);
  const viewer = await sessionViewer(kit, account.token);
  const projects = projectsOf(viewer);
  const mcp = mcpServiceOf(viewer, noMcpConnector);
  return {
    id: account.userId,
    projects,
    mcp,
    service: new PersonasService(
      appMongo,
      models,
      avatars,
      projects,
      mcp,
      new SkillsService(appMongo, viewer),
      viewer,
      async (id) => ({
        id,
        name: options.name ?? "Ada",
      }),
      async () => options.defaultModelId ?? null,
      maturityOf(),
      new NicknamesService(appMongo, viewer, async () => viewer?.name ?? ""),
      new PersonaConversationsService(appMongo, viewer, () => new Date()),
    ),
  };
}

// A mongo whose `personas.<call>` runs `then` once it has read: the owner's
// change lands between the admin's read and write.
function racing(call: "findById" | "findMany", then: () => Promise<unknown>) {
  const personas = appMongo.db.personas;
  const wrapped = new Proxy(personas, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property !== call)
        return typeof value === "function" ? value.bind(target) : value;
      return async (...args: unknown[]) => {
        const read = await (
          value as (...a: unknown[]) => Promise<unknown>
        ).apply(target, args);
        await then();
        return read;
      };
    },
  });
  return {
    as: () => ({ db: { personas: wrapped } }),
  } as unknown as typeof appMongo;
}

const refused = (code: string) => ({ extensions: { code } });
const create = (service: PersonasService, name: string, extra = {}) =>
  makePersona(service, { name, defaultModelId: model, ...extra });

describe("PersonasService: the featured catalogue", () => {
  async function team(owner: Awaited<ReturnType<typeof member>>, name: string) {
    return String(
      (await create(owner.service, name, { visibility: "TEAM" }))._id,
    );
  }

  test("features last, unfeatures, and is idempotent", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const [a, b] = [await team(ada, "Feat a"), await team(ada, "Feat b")];
    expect(await admin.service.setFeatured(a, true)).toMatchObject({
      featured: true,
      featuredRank: 0,
    });
    expect(await admin.service.setFeatured(b, true)).toMatchObject({
      featuredRank: 1,
    });
    expect(await admin.service.setFeatured(b, true)).toMatchObject({
      featuredRank: 1,
    });
    const shelf = await ada.service.catalogue({
      filter: { featuredOnly: true },
    });
    expect(shelf.edges.map((e) => e.node.name)).toEqual(["Feat a", "Feat b"]);
    expect(await admin.service.setFeatured(a, false)).toMatchObject({
      featured: false,
      featuredRank: null,
    });
    const after = await ada.service.catalogue({
      filter: { featuredOnly: true },
    });
    expect(after.edges.map((e) => e.node.name)).toEqual(["Feat b"]);
  });

  test("reorders: the listed first, the others after, all or nothing", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const ids: string[] = [];
    for (const name of ["R1", "R2", "R3"]) {
      const id = await team(ada, name);
      await admin.service.setFeatured(id, true);
      ids.push(id);
    }
    const [r1, r2, r3] = ids as [string, string, string];
    const reordered = await admin.service.reorderFeatured([r3, r1]);
    expect(reordered.map((p) => [p.name, p.featuredRank])).toEqual([
      ["R3", 0],
      ["R1", 1],
      ["R2", 2],
    ]);
    const error = await admin.service
      .reorderFeatured([r2, "0123456789abcdef01234567", r2])
      .catch((e) => e);
    expect(error.extensions.fields).toMatchObject([
      { path: "ids.1", code: "personas.errors.not-found" },
      { path: "ids.2", code: "validation.errors.invalid" },
    ]);
    const unchanged = await ada.service.catalogue({
      filter: { featuredOnly: true },
    });
    expect(unchanged.edges.map((e) => e.node.name)).toEqual(["R3", "R1", "R2"]);
  });

  test("a deleted featured persona leaves the shelf", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const id = await team(ada, "Soon gone");
    await admin.service.setFeatured(id, true);
    await ada.service.remove(id);
    const shelf = await ada.service.catalogue({
      filter: { featuredOnly: true },
    });
    expect(shelf.totalCount).toBe(0);
    await expect(admin.service.setFeatured(id, false)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
  });

  test("an owner who goes PRIVATE between the admin's read and write is not featured", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const id = await team(ada, "Flips");
    const flip = () =>
      appMongo.db.personas.raw.updateOne(
        { _id: new ObjectId(id) },
        { $set: { visibility: "private" } },
      );
    const viewer = await sessionViewer(
      kit,
      (await signedInAccount(kit, { role: "admin" })).token,
    );
    const racy = new PersonasService(
      racing("findById", flip),
      models,
      avatars,
      projectsOf(viewer),
      mcpServiceOf(viewer, noMcpConnector),
      new SkillsService(appMongo, viewer),
      viewer,
      async (i) => ({ id: i, name: "x" }),
      async () => null,
      maturityOf(),
      new NicknamesService(appMongo, viewer, async () => viewer?.name ?? ""),
      new PersonaConversationsService(appMongo, viewer, () => new Date()),
    );
    await expect(racy.setFeatured(id, true)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
    const stored = await appMongo.db.personas.findById(id);
    expect(stored).toMatchObject({ featured: false, featuredRank: null });
    expect(admin).toBeDefined();
  });

  test("a persona that goes PRIVATE during a reorder is not written nor returned", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const [a, b] = [await team(ada, "Keep"), await team(ada, "Leave")];
    await admin.service.setFeatured(a, true);
    await admin.service.setFeatured(b, true);
    const flip = () =>
      appMongo.db.personas.raw.updateOne(
        { _id: new ObjectId(b) },
        { $set: { visibility: "private" } },
      );
    const viewer = await sessionViewer(
      kit,
      (await signedInAccount(kit, { role: "admin" })).token,
    );
    const racy = new PersonasService(
      racing("findMany", flip),
      models,
      avatars,
      projectsOf(viewer),
      mcpServiceOf(viewer, noMcpConnector),
      new SkillsService(appMongo, viewer),
      viewer,
      async (i) => ({ id: i, name: "x" }),
      async () => null,
      maturityOf(),
      new NicknamesService(appMongo, viewer, async () => viewer?.name ?? ""),
      new PersonaConversationsService(appMongo, viewer, () => new Date()),
    );
    const out = await racy.reorderFeatured([b, a]);
    expect(out.map((p) => p.name)).toEqual(["Keep"]);
    expect((await appMongo.db.personas.findById(b))?.featuredRank).toBe(1);
  });

  test("concurrent featurings end with distinct ranks", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const ids = await Promise.all(
      ["C1", "C2", "C3", "C4"].map((name) => team(ada, name)),
    );
    await Promise.all(ids.map((id) => admin.service.setFeatured(id, true)));
    const ranks = (
      await appMongo.db.personas.findMany({ filter: { featured: true } })
    ).map((p) => p.featuredRank);
    expect(ranks.sort((x, y) => (x ?? 0) - (y ?? 0))).toEqual([0, 1, 2, 3]);
  });

  test("deleting a featured persona unfeatures it and clears its rank", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const ada = await member();
    const admin = await member({ role: "admin" });
    const id = await team(ada, "Retiring");
    await admin.service.setFeatured(id, true);
    await ada.service.remove(id);
    const kept = await ada.service.findIncludingDeleted(id);
    expect(kept).toMatchObject({ featured: false, featuredRank: null });
  });

  test("a persona shows its owner's id and name through the port", async () => {
    const ada = await member({ name: "Alice" });
    expect(await ada.service.ownerOf(ada.id)).toEqual({
      id: ada.id,
      name: "Alice",
    });
  });
});
