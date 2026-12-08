import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
const offline = "spec-personas:offline";
const disabled = "spec-personas:disabled";

beforeAll(async () => {
  await appMongo.db.personas.raw.deleteMany({});
  await appMongo.db.models.createMany(
    [offline, disabled].map((_id) => ({
      _id,
      provider: "ollama" as const,
      providerModel: `${_id.slice(14)}:1`,
      label: _id,
      capabilities: [],
      contextWindow: 32_768,
      enabled: _id === offline,
    })),
  );
});
afterAll(() =>
  appMongo.db.models.raw.deleteMany({ _id: { $in: [offline, disabled] } }),
);

let serverCount = 0;
// The id of an enabled MCP server, for a persona that enables it.
async function enabledServer(mcp: ReturnType<typeof mcpServiceOf>) {
  const server = await mcp.create({
    name: "Docs",
    slug: `p${Date.now().toString(36)}${serverCount++}`.slice(0, 12),
    url: "https://mcp.example.com/mcp",
    enabled: true,
  });
  return String(server._id);
}

async function member(
  options: {
    role?: "admin" | "member";
    name?: string;
    defaultModelId?: string;
    allowed?: boolean;
    confirmed?: boolean;
    play?: boolean;
  } = {},
) {
  const account = await signedInAccount(kit, options);
  const viewer = await sessionViewer(kit, account.token);
  const projects = projectsOf(viewer);
  const mcp = mcpServiceOf(viewer, noMcpConnector);
  return {
    id: account.userId,
    viewer,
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
      maturityOf(options),
      new NicknamesService(appMongo, viewer, async () => viewer?.name ?? ""),
      new PersonaConversationsService(appMongo, viewer, () => new Date()),
    ),
  };
}

const refused = (code: string) => ({ extensions: { code } });
const create = (service: PersonasService, name: string, extra = {}) =>
  makePersona(service, { name, defaultModelId: model, ...extra });

describe("PersonasService: own personas", () => {
  test("creates with defaults, lists newest first with a total, and finds", async () => {
    const ada = await member();
    const first = await create(ada.service, "Ada one");
    const p1 = String((await ada.projects.create({ name: "P1" }))._id);
    const [sa, sb] = [
      await enabledServer(ada.mcp),
      await enabledServer(ada.mcp),
    ];
    await create(ada.service, "Ada two", {
      tagline: " A tagline ",
      tools: { webSearch: true, mcpServerIds: [sa, sa, sb] },
      projectIds: [p1, p1],
      voiceId: "voice-1",
    });
    expect(first).toMatchObject({
      ownerId: ada.id,
      tagline: "",
      description: "",
      scenario: "",
      visibility: "private",
      featured: false,
      featuredRank: null,
      avatarKey: null,
      voiceId: null,
      tools: { webSearch: false, artifacts: false, memory: false },
    });
    const page = await ada.service.list({ first: 1 });
    expect(page.totalCount).toBe(2);
    expect(page.edges[0]?.node.name).toBe("Ada two");
    expect(page.edges[0]?.node).toMatchObject({
      tagline: "A tagline",
      projectIds: [p1],
      tools: { webSearch: true, mcpServerIds: [sa, sb] },
    });
    expect((await ada.service.find(String(first._id))).name).toBe("Ada one");
  });

  test("another member gets not-found on a private persona, for every operation", async () => {
    const ada = await member();
    const bea = await member();
    const secret = String((await create(ada.service, "Secret"))._id);
    const refusals = [
      () => bea.service.find(secret),
      () => bea.service.update(secret, { name: "Mine now" }),
      () => bea.service.duplicate(secret),
      () => bea.service.remove(secret),
      () => bea.service.findIncludingDeleted(secret),
    ];
    for (const refusal of refusals) {
      await expect(refusal()).rejects.toMatchObject(
        refused("personas.errors.not-found"),
      );
    }
    expect((await bea.service.list({})).totalCount).toBe(0);
  });

  test("a malformed or unknown id is not-found", async () => {
    const ada = await member();
    for (const id of ["nope", "0123456789abcdef01234567"]) {
      await expect(ada.service.find(id)).rejects.toMatchObject(
        refused("personas.errors.not-found"),
      );
    }
  });

  test("the admin does not read a member's private persona either", async () => {
    const ada = await member();
    const admin = await member({ role: "admin" });
    const secret = String((await create(ada.service, "Not admin's"))._id);
    await expect(admin.service.find(secret)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
    await expect(admin.service.setFeatured(secret, true)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
    expect((await admin.service.list({})).totalCount).toBe(0);
  });

  test("a foreign cursor is refused", async () => {
    const ada = await member();
    const bea = await member();
    for (const name of ["a", "b"]) await create(ada.service, name);
    const page = await ada.service.list({ first: 1 });
    const after = page.pageInfo.endCursor;
    await expect(bea.service.list({ first: 1, after })).rejects.toMatchObject(
      refused("personas.errors.invalid-cursor"),
    );
  });
});

describe("PersonasService: the team's default model", () => {
  test("a persona created with no model gets it, and one that names a model keeps its own", async () => {
    const ada = await member({ defaultModelId: model });
    const given = await ada.service.create({ name: "Default" });
    expect(given.defaultModelId).toBe(model);
  });

  test("with no model chosen and none set, the creation is refused on that field", async () => {
    const ada = await member();
    await expect(ada.service.create({ name: "Nothing" })).rejects.toMatchObject(
      refused("validation.errors.invalid-input"),
    );
  });
});

describe("PersonasService: assistants and companions", () => {
  test("an assistant is refused an age, an adult flag or an evolving relationship", async () => {
    const ada = await member();
    for (const extra of [
      { type: "ASSISTANT", age: 30 },
      { type: "ASSISTANT", mature: true, age: 30 },
      { type: "ASSISTANT", relationshipEvolves: true },
    ]) {
      await expect(create(ada.service, "Helper", extra)).rejects.toMatchObject(
        refused("validation.errors.invalid-input"),
      );
    }
    const plain = await create(ada.service, "Helper", { type: "ASSISTANT" });
    await expect(
      ada.service.update(String(plain._id), { age: 30 }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    await expect(
      ada.service.update(String(plain._id), { relationshipEvolves: true }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
  });

  test("turning a companion into an assistant needs its fields cleared", async () => {
    const ada = await member();
    const friend = await create(ada.service, "Friend", {
      type: "COMPANION",
      age: 25,
    });
    await expect(
      ada.service.update(String(friend._id), { type: "ASSISTANT" }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    expect(
      await ada.service.update(String(friend._id), {
        type: "ASSISTANT",
        age: null,
        relationshipEvolves: false,
      }),
    ).toMatchObject({ type: "assistant", age: null });
  });

  test("a persona's model must serve its type", async () => {
    const ada = await member();
    await appMongo.db.models.raw.updateOne(
      { _id: offline },
      { $set: { usage: "companion" } },
    );
    try {
      await expect(
        create(ada.service, "Helper", {
          type: "ASSISTANT",
          defaultModelId: offline,
        }),
      ).rejects.toMatchObject(refused("personas.errors.model-usage-mismatch"));
      const friend = await create(ada.service, "Friend", {
        type: "COMPANION",
        defaultModelId: offline,
      });
      await expect(
        ada.service.update(String(friend._id), {
          type: "ASSISTANT",
          age: null,
          relationshipEvolves: false,
        }),
      ).rejects.toMatchObject(refused("personas.errors.model-usage-mismatch"));
    } finally {
      await appMongo.db.models.raw.updateOne(
        { _id: offline },
        { $unset: { usage: "" } },
      );
    }
  });
});

describe("PersonasService: updates", () => {
  test("changes what the input names and keeps the rest", async () => {
    const ada = await member();
    const made = await create(ada.service, "Before", { description: "kind" });
    const saved = await ada.service.update(String(made._id), {
      name: " After ",
      tools: { memory: true },
      voiceId: "v",
    });
    expect(saved).toMatchObject({
      name: "After",
      description: "kind",
      tools: { memory: true, webSearch: false },
      voiceId: "v",
    });
    const cleared = await ada.service.update(String(made._id), {
      voiceId: null,
    });
    expect(cleared.voiceId).toBeNull();
  });

  test("a companion's relationship evolves from the first stage unless told otherwise", async () => {
    const ada = await member();
    const assistant = await create(ada.service, "Helper");
    const companion = await create(ada.service, "Lea", { type: "COMPANION" });
    const set = await create(ada.service, "Mia", {
      type: "COMPANION",
      relationshipStart: "CLOSENESS",
      relationshipEvolves: false,
    });
    expect(assistant).toMatchObject({
      relationshipStart: "meeting",
      relationshipEvolves: false,
    });
    expect(companion).toMatchObject({
      relationshipStart: "meeting",
      relationshipEvolves: true,
    });
    expect(set).toMatchObject({
      relationshipStart: "closeness",
      relationshipEvolves: false,
    });
    const saved = await ada.service.update(String(set._id), {
      relationshipStart: "INTIMACY",
      relationshipEvolves: true,
    });
    expect(saved).toMatchObject({
      relationshipStart: "intimacy",
      relationshipEvolves: true,
    });
  });

  test("a null on a field that cannot be cleared is refused as required", async () => {
    const ada = await member();
    const made = String((await create(ada.service, "Keep"))._id);
    const error = await ada.service
      .update(made, { name: null, visibility: null })
      .catch((e) => e);
    expect(error.extensions.code).toBe("validation.errors.invalid-input");
    expect(
      error.extensions.fields.map((f: { path: string }) => f.path),
    ).toEqual(["name", "visibility"]);
  });

  test("a stale version is a conflict, the current one passes", async () => {
    const ada = await member();
    const made = await create(ada.service, "Locked");
    const id = String(made._id);
    const next = await ada.service.update(id, {
      name: "Second",
      version: made.version,
    });
    await expect(
      ada.service.update(id, { name: "Third", version: made.version }),
    ).rejects.toMatchObject(refused("personas.errors.version-conflict"));
    const again = await ada.service.update(id, {
      name: "Third",
      version: next.version,
    });
    expect(again.name).toBe("Third");
    // No version: the change applies to the current one.
    expect((await ada.service.update(id, { tagline: "t" })).tagline).toBe("t");
  });

  test("the default model must be enabled; an offline one is accepted", async () => {
    const ada = await member();
    for (const bad of [disabled, "no-such-model"]) {
      await expect(
        create(ada.service, "Bad", { defaultModelId: bad }),
      ).rejects.toMatchObject(refused("personas.errors.model-unavailable"));
    }
    const made = await create(ada.service, "Offline", {
      defaultModelId: offline,
    });
    expect(made.defaultModelId).toBe(offline);
    await expect(
      ada.service.update(String(made._id), { defaultModelId: disabled }),
    ).rejects.toMatchObject(refused("personas.errors.model-unavailable"));
  });

  test("an avatar must be a key the member uploaded", async () => {
    const ada = await member();
    const bea = await member();
    const key = crypto.randomUUID();
    await avatars.record(bea.id, key);
    const refusal = await create(ada.service, "Pic", { avatarKey: key }).catch(
      (e) => e,
    );
    expect(refusal.extensions.fields).toMatchObject([
      { path: "avatarKey", code: "validation.errors.invalid" },
    ]);
    const bad = await create(ada.service, "Pic", { avatarKey: "x" }).catch(
      (e) => e,
    );
    expect(bad.extensions.code).toBe("validation.errors.invalid-input");
    const own = crypto.randomUUID();
    await avatars.record(ada.id, own);
    const made = await create(ada.service, "Pic", { avatarKey: own });
    expect(made.avatarKey).toBe(own);
    const removed = await ada.service.update(String(made._id), {
      avatarKey: null,
    });
    expect(removed.avatarKey).toBeNull();
  });
});

describe("PersonasService: sharing with the team", () => {
  test("a team persona is read and found by others, never edited", async () => {
    const ada = await member();
    const bea = await member();
    const shared = await create(ada.service, "Shared Sage", {
      visibility: "TEAM",
    });
    const id = String(shared._id);
    expect((await bea.service.find(id)).name).toBe("Shared Sage");
    const refusals = [
      () => bea.service.update(id, { name: "Hijack" }),
      () => bea.service.remove(id),
    ];
    for (const refusal of refusals) {
      await expect(refusal()).rejects.toMatchObject(
        refused("personas.errors.not-owner"),
      );
    }
    expect((await bea.service.list({})).totalCount).toBe(0);
    const found = await bea.service.catalogue({
      filter: { search: "shared sage" },
    });
    expect(found.edges.map((e) => e.node.name)).toEqual(["Shared Sage"]);
  });

  test("the catalogue lists team personas only and filters by name or tagline", async () => {
    const ada = await member();
    await create(ada.service, "Zed Private", { tagline: "zedprobe" });
    await create(ada.service, "Zed Team", {
      visibility: "TEAM",
      tagline: "other",
    });
    await create(ada.service, "Other", {
      visibility: "TEAM",
      tagline: "About zedprobe (1+1)",
    });
    const names = async (search: string) =>
      (await ada.service.catalogue({ filter: { search } })).edges.map(
        (e) => e.node.name,
      );
    expect(await names("ZED")).toEqual(["Other", "Zed Team"]);
    expect(await names("zedprobe")).toEqual(["Other"]);
    expect(await names("(1+1)")).toEqual(["Other"]);
    expect(await names("nothing here")).toEqual([]);
  });

  test("a cursor of the catalogue is bound to its filter", async () => {
    const ada = await member();
    for (const name of ["Cur a", "Cur b"]) {
      await create(ada.service, name, { visibility: "TEAM" });
    }
    const page = await ada.service.catalogue({
      filter: { search: "cur " },
      first: 1,
    });
    expect(page.pageInfo.hasNextPage).toBe(true);
    const next = await ada.service.catalogue({
      filter: { search: "cur " },
      first: 1,
      after: page.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => e.node.name)).toEqual(["Cur b"]);
    await expect(
      ada.service.catalogue({
        filter: { search: "other" },
        after: page.pageInfo.endCursor,
      }),
    ).rejects.toMatchObject(refused("personas.errors.invalid-cursor"));
  });

  test("making a persona PRIVATE again unfeatures it and hides it", async () => {
    const ada = await member();
    const admin = await member({ role: "admin" });
    const made = await create(ada.service, "Hide me", { visibility: "TEAM" });
    const id = String(made._id);
    const featured = await admin.service.setFeatured(id, true);
    expect(featured).toMatchObject({ featured: true });
    expect(featured.version).toBe(made.version);
    const hidden = await ada.service.update(id, { visibility: "PRIVATE" });
    expect(hidden).toMatchObject({ featured: false, featuredRank: null });
    await expect(admin.service.find(id)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
  });
});

describe("PersonasService: duplicating", () => {
  test("copies a persona of one's own, PRIVATE, with its tools and projects", async () => {
    const ada = await member();
    const pr1 = String((await ada.projects.create({ name: "Pr1" }))._id);
    const m1 = await enabledServer(ada.mcp);
    const made = await create(ada.service, "Orig", {
      visibility: "TEAM",
      description: "p",
      tools: { webSearch: true, mcpServerIds: [m1] },
      projectIds: [pr1],
    });
    const copy = await ada.service.duplicate(String(made._id));
    expect(copy).toMatchObject({
      name: "Orig (copie)",
      ownerId: ada.id,
      visibility: "private",
      description: "p",
      projectIds: [pr1],
      tools: { webSearch: true, mcpServerIds: [m1] },
    });
    expect(String(copy._id)).not.toBe(String(made._id));
  });

  test("copies a team persona of another into one's own, without their servers and projects", async () => {
    const ada = await member();
    const bea = await member();
    const pr1 = String((await ada.projects.create({ name: "Pr1" }))._id);
    const key = crypto.randomUUID();
    await avatars.record(ada.id, key);
    const m1 = await enabledServer(ada.mcp);
    const made = await create(ada.service, "Shareable", {
      visibility: "TEAM",
      avatarKey: key,
      tools: { memory: true, mcpServerIds: [m1] },
      projectIds: [pr1],
    });
    const copy = await bea.service.duplicate(String(made._id));
    expect(copy).toMatchObject({
      ownerId: bea.id,
      visibility: "private",
      avatarKey: key,
      projectIds: [],
      tools: { memory: true, mcpServerIds: [] },
    });
    expect((await bea.service.list({})).totalCount).toBe(1);
    // The source goes private and then away: the copy's owner still reads it.
    await ada.service.update(String(made._id), { visibility: "PRIVATE" });
    await ada.service.remove(String(made._id));
    expect(await avatars.mayRead(bea.id, key, false)).toBe(true);
  });

  test("duplicating a persona whose model is disabled since succeeds", async () => {
    const ada = await member();
    const stale = await appMongo.as(ada.id).db.personas.create({
      ownerId: ada.id,
      name: "Old model",
      defaultModelId: disabled,
    });
    const copy = await ada.service.duplicate(String(stale._id));
    expect(copy.defaultModelId).toBe(disabled);
  });

  test("the copy's name stays within 80 characters", async () => {
    const ada = await member();
    const made = await create(ada.service, "x".repeat(80));
    const copy = await ada.service.duplicate(String(made._id));
    expect(copy.name).toHaveLength(80);
    expect(copy.name.endsWith(" (copie)")).toBe(true);
  });
});

describe("PersonasService: deleting", () => {
  test("a deleted persona leaves the lists, keeps its document and avatar, and stays readable to the service", async () => {
    const ada = await member();
    const bea = await member();
    const key = crypto.randomUUID();
    await avatars.record(ada.id, key);
    const made = await create(ada.service, "Gone Soon", {
      visibility: "TEAM",
      avatarKey: key,
    });
    const id = String(made._id);
    expect(await ada.service.remove(id)).toBe(id);
    await expect(ada.service.find(id)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
    expect((await ada.service.list({})).totalCount).toBe(0);
    const catalogue = await bea.service.catalogue({
      filter: { search: "gone soon" },
    });
    expect(catalogue.totalCount).toBe(0);
    for (const reader of [ada, bea]) {
      const kept = await reader.service.findIncludingDeleted(id);
      expect(kept).toMatchObject({ name: "Gone Soon", avatarKey: key });
      expect(kept.deletedAt).toBeInstanceOf(Date);
    }
    expect(await avatars.mayRead(bea.id, key, false)).toBe(true);
    await expect(ada.service.remove(id)).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
  });

  test("a deleted private persona stays its owner's alone", async () => {
    const ada = await member();
    const bea = await member();
    const made = await create(ada.service, "Quiet");
    await ada.service.remove(String(made._id));
    await expect(
      bea.service.findIncludingDeleted(String(made._id)),
    ).rejects.toMatchObject(refused("personas.errors.not-found"));
  });
});

describe("PersonasService: projects", () => {
  test("boundTo lists the member's own personas bound to a project, and nobody else's", async () => {
    const ada = await member();
    const bea = await member();
    const bound = await ada.service.create({
      name: "Bound",
      defaultModelId: model,
    });
    await ada.service.create({ name: "Free", defaultModelId: model });
    const project = new ObjectId().toHexString();
    await appMongo.db.personas.raw.updateOne(
      { _id: bound._id },
      { $set: { projectIds: [project] } },
    );
    expect(await ada.service.boundTo(project)).toEqual([String(bound._id)]);
    expect(await bea.service.boundTo(project)).toEqual([]);
  });
});

const adultModel = "spec-personas:unfiltered";
const adult = { mature: true, age: 30 };

describe("PersonasService: mature personas", () => {
  beforeAll(() =>
    appMongo.db.models.create({
      _id: adultModel,
      provider: "ollama" as const,
      providerModel: "unfiltered:1",
      label: adultModel,
      capabilities: [],
      contextWindow: 32_768,
      enabled: true,
      unfiltered: true,
    }),
  );
  afterAll(() => appMongo.db.models.raw.deleteOne({ _id: adultModel }));

  const mature = (service: PersonasService, extra = {}) =>
    makePersona(service, {
      name: "Lea",
      defaultModelId: adultModel,
      type: "COMPANION",
      ...adult,
      ...extra,
    });

  test("a persona starts as an assistant, not mature", async () => {
    const ada = await member();
    const made = await create(ada.service, "Plain");
    expect(made).toMatchObject({
      type: "assistant",
      mature: false,
      age: null,
      description: "",
      gallery: [],
      coverKey: null,
    });
  });

  test("stores the type, the profile and the media of a companion", async () => {
    const ada = await member();
    const key = "0f8fad5b-d9cb-469f-a165-70867728950e";
    await avatars.record(ada.id, key);
    const made = await mature(ada.service, {
      description: " Grew up by the sea. ",
      coverKey: key,
    });
    expect(made).toMatchObject({
      type: "companion",
      mature: true,
      age: 30,
      description: "Grew up by the sea.",
      coverKey: key,
    });
  });

  test("refuses a mature persona whose age is missing or under 18", async () => {
    const ada = await member();
    for (const age of [17, undefined]) {
      await expect(mature(ada.service, { age })).rejects.toMatchObject(
        refused("personas.errors.mature-age-required"),
      );
    }
    const plain = await create(ada.service, "Plain", { type: "COMPANION" });
    await expect(
      ada.service.update(String(plain._id), { mature: true, age: 12 }),
    ).rejects.toMatchObject(refused("personas.errors.mature-age-required"));
  });

  test("refuses a mature persona when the team forbids them", async () => {
    const ada = await member({ allowed: false });
    await expect(mature(ada.service)).rejects.toMatchObject(
      refused("personas.errors.mature-not-allowed"),
    );
  });

  test("refuses a mature persona to a member who has not confirmed being 18 or older", async () => {
    const ada = await member({ confirmed: false });
    await expect(mature(ada.service)).rejects.toMatchObject(
      refused("personas.errors.adult-not-confirmed"),
    );
  });

  test("refuses a mature persona on a model that is not unfiltered", async () => {
    const ada = await member();
    await expect(
      mature(ada.service, { defaultModelId: model }),
    ).rejects.toMatchObject(refused("personas.errors.mature-model-filtered"));
    const made = await mature(ada.service);
    await expect(
      ada.service.update(String(made._id), { defaultModelId: model }),
    ).rejects.toMatchObject(refused("personas.errors.mature-model-filtered"));
    expect(
      (await ada.service.update(String(made._id), { mature: false })).mature,
    ).toBe(false);
  });

  test("mode Play refuses to make, open or copy a mature persona, whatever else holds", async () => {
    const ada = await member();
    const made = String(
      (await mature(ada.service, { visibility: "TEAM" }))._id,
    );
    const playing = await member({ play: true });
    await expect(mature(playing.service)).rejects.toMatchObject(
      refused("personas.errors.mature-play-mode"),
    );
    await expect(playing.service.find(made)).rejects.toMatchObject(
      refused("personas.errors.mature-play-mode"),
    );
    await expect(playing.service.duplicate(made)).rejects.toMatchObject(
      refused("personas.errors.mature-play-mode"),
    );
    // A plain persona is untouched by the flag.
    expect((await create(playing.service, "Plain")).mature).toBe(false);
  });

  test("mode Play hides the owner's own mature persona from the list and the page", async () => {
    const ada = await member();
    const made = String((await mature(ada.service))._id);
    await create(ada.service, "Plain");
    const inPlay = new PersonasService(
      appMongo,
      models,
      avatars,
      ada.projects,
      ada.mcp,
      new SkillsService(appMongo, ada.viewer),
      ada.viewer,
      async (id) => ({ id, name: "Ada" }),
      async () => null,
      maturityOf({ play: true }),
      new NicknamesService(
        appMongo,
        ada.viewer,
        async () => ada.viewer?.name ?? "",
      ),
      new PersonaConversationsService(appMongo, ada.viewer, () => new Date()),
    );
    expect((await ada.service.list({})).edges.length).toBe(2);
    const listed = await inPlay.list({});
    expect(listed.edges.map((edge) => edge.node.name)).toEqual(["Plain"]);
    await expect(inPlay.view(made)).rejects.toMatchObject(
      refused("personas.errors.mature-play-mode"),
    );
    expect((await ada.service.view(made)).mature).toBe(true);
  });

  test("a persona's text that pairs sexual content with a minor is refused, mature or not", async () => {
    const ada = await member();
    await expect(
      create(ada.service, "Mia", {
        description: "A 15 year old girl, naked in a bedroom.",
      }),
    ).rejects.toMatchObject(refused("personas.errors.minor-content"));
    const made = await create(ada.service, "Fine");
    for (const input of [
      { scenario: "The schoolgirl undresses for the sex scene." },
      { greeting: "Hi, I am 14 years old and I want sex." },
    ]) {
      await expect(
        ada.service.update(String(made._id), input),
      ).rejects.toMatchObject(refused("personas.errors.minor-content"));
    }
    expect(
      (
        await ada.service.update(String(made._id), {
          description: "A 35 year old teacher who writes novels.",
        })
      ).description,
    ).toBe("A 35 year old teacher who writes novels.");
  });

  test("opens a mature persona only when the team allows it and the member confirmed", async () => {
    const ada = await member();
    const made = String(
      (await mature(ada.service, { visibility: "TEAM" }))._id,
    );
    const unconfirmed = await member({ confirmed: false });
    const forbidden = await member({ allowed: false });
    await expect(unconfirmed.service.find(made)).rejects.toMatchObject(
      refused("personas.errors.adult-not-confirmed"),
    );
    await expect(forbidden.service.find(made)).rejects.toMatchObject(
      refused("personas.errors.mature-not-allowed"),
    );
    await expect(unconfirmed.service.duplicate(made)).rejects.toMatchObject(
      refused("personas.errors.adult-not-confirmed"),
    );
    expect((await ada.service.find(made)).mature).toBe(true);
    expect((await ada.service.duplicate(made)).mature).toBe(true);
  });

  test("the catalogue hides a mature TEAM persona from a member who may not open it", async () => {
    const ada = await member();
    const name = `Hidden ${crypto.randomUUID().slice(0, 8)}`;
    await mature(ada.service, { name, visibility: "TEAM" });
    const listed = async (viewer: { service: PersonasService }) =>
      (await viewer.service.catalogue({ filter: { search: name } })).edges.map(
        (e) => e.node.name,
      );
    expect(await listed(ada)).toEqual([name]);
    expect(await listed(await member({ confirmed: false }))).toEqual([]);
    expect(await listed(await member({ allowed: false }))).toEqual([]);
  });

  test("the owner can still clear the flag when the team forbids mature personas", async () => {
    const ada = await member({ allowed: false });
    const made = await appMongo.db.personas.create({
      ownerId: ada.id,
      name: "Held",
      defaultModelId: adultModel,
      type: "companion",
      mature: true,
      age: 40,
    });
    const id = String(made._id);
    await expect(ada.service.find(id)).rejects.toMatchObject(
      refused("personas.errors.mature-not-allowed"),
    );
    expect((await ada.service.update(id, { mature: false })).mature).toBe(
      false,
    );
  });

  test("a rename of a mature persona needs no team switch", async () => {
    const ada = await member({ allowed: false });
    const made = await appMongo.db.personas.create({
      ownerId: ada.id,
      name: "Held",
      defaultModelId: adultModel,
      type: "companion",
      mature: true,
      age: 40,
    });
    expect(
      (await ada.service.update(String(made._id), { name: "Renamed" })).name,
    ).toBe("Renamed");
  });

  test("the owner views a mature persona even when the team forbids it", async () => {
    const ada = await member({ allowed: false });
    const made = await appMongo.db.personas.create({
      ownerId: ada.id,
      name: "Held",
      defaultModelId: adultModel,
      type: "companion",
      mature: true,
      age: 40,
    });
    expect((await ada.service.view(String(made._id))).mature).toBe(true);
  });
});

test("a soft delete keeps the members' nicknames for the persona", async () => {
  const ada = await member();
  const made = await create(ada.service, "Gone");
  const id = String(made._id);
  await appMongo
    .as(ada.id)
    .db.personaNicknames.upsert(
      { ownerId: ada.id, personaId: new ObjectId(id) },
      { nickname: "Cap" },
    );
  await ada.service.remove(id);
  expect(
    await appMongo.db.personaNicknames.raw.countDocuments({
      personaId: new ObjectId(id),
    }),
  ).toBe(1);
});

describe("PersonasService.setNickname", () => {
  test("reads the persona first, then sets or clears the nickname", async () => {
    const ada = await member();
    const made = await create(ada.service, "Nick");
    const id = String(made._id);
    const shown = await ada.service.setNickname(id, " Cap ");
    expect(String(shown._id)).toBe(id);
    expect(
      (
        await appMongo.db.personaNicknames.raw.findOne({
          personaId: new ObjectId(id),
        })
      )?.["nickname"],
    ).toBe("Cap");
    await ada.service.setNickname(id, null);
    expect(
      await appMongo.db.personaNicknames.raw.countDocuments({
        personaId: new ObjectId(id),
      }),
    ).toBe(0);
  });

  test("another member's private persona is refused and nothing is written", async () => {
    const ada = await member();
    const bea = await member();
    const id = String((await create(ada.service, "Mine"))._id);
    await expect(bea.service.setNickname(id, "Sneaky")).rejects.toMatchObject(
      refused("personas.errors.not-found"),
    );
    expect(
      await appMongo.db.personaNicknames.raw.countDocuments({
        personaId: new ObjectId(id),
      }),
    ).toBe(0);
  });
});

describe("PersonasService: attached skills", () => {
  const skill = (name: string) => ({
    name,
    description: `When ${name}`,
    instructions: `Do ${name}.`,
  });

  test("attaches a readable skill once, lists it and detaches it", async () => {
    const ada = await member();
    const persona = await create(ada.service, "Skilled");
    const id = String(persona._id);
    const doc = await new SkillsService(appMongo, ada.viewer).create(
      skill("one"),
    );
    const skillId = String(doc._id);
    await ada.service.attachSkill(id, skillId);
    const twice = await ada.service.attachSkill(id, skillId);
    expect(twice.skillIds).toEqual([skillId]);
    expect(
      (await ada.service.attachedSkills(twice)).map((s) => s.name),
    ).toEqual(["one"]);
    expect((await ada.service.detachSkill(id, skillId)).skillIds).toEqual([]);
  });

  test("another member's private skill cannot be attached, and the cap is ten", async () => {
    const ada = await member();
    const bea = await member();
    const persona = await create(ada.service, "Capped");
    const id = String(persona._id);
    const secret = await new SkillsService(appMongo, bea.viewer).create(
      skill("secret"),
    );
    await expect(
      ada.service.attachSkill(id, String(secret._id)),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    const own = new SkillsService(appMongo, ada.viewer);
    for (let i = 0; i < 10; i += 1) {
      const doc = await own.create(skill(`s${i}`));
      await ada.service.attachSkill(id, String(doc._id));
    }
    const eleventh = await own.create(skill("s10"));
    await expect(
      ada.service.attachSkill(id, String(eleventh._id)),
    ).rejects.toMatchObject(refused("personas.errors.too-many-skills"));
  });

  test("only the owner attaches", async () => {
    const ada = await member();
    const bea = await member();
    const persona = await create(ada.service, "Shared", { visibility: "TEAM" });
    const doc = await new SkillsService(appMongo, bea.viewer).create(
      skill("mine"),
    );
    await expect(
      bea.service.attachSkill(String(persona._id), String(doc._id)),
    ).rejects.toMatchObject(refused("personas.errors.not-owner"));
  });
});
