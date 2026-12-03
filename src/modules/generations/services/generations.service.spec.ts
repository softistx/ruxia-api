import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import { appMongo } from "../../../config/db";
import type { PersonaDocument } from "../../personas/models";
import { notFound } from "../../personas/personas.errors";
import type { GenerationPersonas } from "../generations.integrity";
import type { ApplyField } from "../generations.rules";
import { MAX_VERSIONS } from "../models";
import type { GenerationWriter, Write } from "./generation-writer.service";
import { GenerationsService } from "./generations.service";
import { TemplatesService } from "./templates.service";

const noUsage = () => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
});

const viewerOf = () => ({ id: crypto.randomUUID(), locale: "en" }) as Viewer;

function setup(
  options: {
    viewer?: Viewer;
    persona?: Partial<PersonaDocument> | null;
    readable?: boolean;
    play?: boolean;
    // Runs while a model call is under way (a concurrent write).
    during?: () => Promise<void>;
  } = {},
) {
  const viewer = options.viewer ?? viewerOf();
  const writes: Write[] = [];
  let count = 0;
  const writer = {
    write: async (input: Write) => {
      writes.push(input);
      await options.during?.();
      count += 1;
      return {
        modelId: "local",
        text: `Text ${count}`,
        translation: input.kind === "image-prompt" ? `Texte ${count}` : null,
        usage: noUsage(),
      };
    },
  } as unknown as GenerationWriter;
  const persona =
    options.persona === null
      ? null
      : ({
          _id: new ObjectId().toHexString(),
          name: "Mira",
          mature: false,
          ...options.persona,
        } as PersonaDocument);
  const applied: { id: string; field: ApplyField; text: string }[] = [];
  const personas: GenerationPersonas = {
    read: async () => {
      if (!persona) throw notFound();
      return persona;
    },
    readOrNull: async () => (options.readable === false ? null : persona),
    apply: async (id, field, text) => {
      applied.push({ id, field, text });
      return persona as PersonaDocument;
    },
  };
  const templates = new TemplatesService(
    appMongo,
    { requireNoMinorContent: () => {} },
    viewer,
  );
  const service = new GenerationsService(
    appMongo,
    writer,
    personas,
    templates,
    options.play ?? false,
    viewer,
    () => new Date(),
  );
  return { service, templates, writes, applied, persona, viewer };
}

const asked = {
  request: "A bio for a baker",
  creativity: "balanced" as const,
};

describe("GenerationsService", () => {
  test("generates and saves a generation with its first version", async () => {
    const run = setup();
    const generation = await run.service.generate(asked);
    expect(generation).toMatchObject({
      title: "A bio for a baker",
      kind: "text",
      mature: false,
      personaId: null,
      modelId: "local",
    });
    expect(generation.versions).toHaveLength(1);
    expect(generation.versions[0]).toMatchObject({
      text: "Text 1",
      instruction: null,
    });
    expect((await run.service.find(String(generation._id))).title).toBe(
      "A bio for a baker",
    );
  });

  test("a blank request is refused before any write", async () => {
    const run = setup();
    await expect(
      run.service.generate({ ...asked, request: "  " }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    expect(run.writes).toHaveLength(0);
  });

  test("the persona feeds the writing and its mature flag is the default", async () => {
    const run = setup({ persona: { mature: true } });
    const generation = await run.service.generate({
      ...asked,
      personaId: String(run.persona?._id),
    });
    expect(run.writes[0]?.persona?.name).toBe("Mira");
    expect(generation.mature).toBe(true);
    expect(String(generation.personaId)).toBe(String(run.persona?._id));
    const explicit = await run.service.generate({
      ...asked,
      personaId: String(run.persona?._id),
      mature: false,
    });
    expect(explicit.mature).toBe(false);
  });

  test("a persona the member may not read refuses the generation", async () => {
    const run = setup({ persona: null });
    await expect(
      run.service.generate({
        ...asked,
        personaId: new ObjectId().toHexString(),
      }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.not-found" },
    });
    expect(run.writes).toHaveLength(0);
  });

  test("a template's kind is used, else the words of the request tell it", async () => {
    const run = setup();
    const template = await run.templates.create({
      label: "Photo",
      prompt: "p",
      kind: "image-prompt",
    });
    const fromTemplate = await run.service.generate({
      ...asked,
      templateId: template.id,
    });
    expect(fromTemplate.kind).toBe("image-prompt");
    expect(fromTemplate.versions[0]?.translation).toBe("Texte 1");
    const detected = await run.service.generate({
      ...asked,
      request: "A midjourney prompt for a knight",
    });
    expect(detected.kind).toBe("image-prompt");
    const forced = await run.service.generate({
      ...asked,
      request: "A midjourney prompt for a knight",
      kind: "text",
    });
    expect(forced.kind).toBe("text");
    await expect(
      run.service.generate({
        ...asked,
        templateId: new ObjectId().toHexString(),
      }),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
  });

  test("regenerating and refining add versions and keep the earlier ones", async () => {
    const run = setup();
    const first = await run.service.generate(asked);
    const firstVersion = first.versions[0];
    if (!firstVersion) throw new Error("the generation has no version");
    const id = String(first._id);
    const second = await run.service.regenerate(id, "creative");
    expect(second.versions.map((v) => v.text)).toEqual(["Text 1", "Text 2"]);
    expect(second.creativity).toBe("creative");
    expect(run.writes[1]?.creativity).toBe("creative");
    const third = await run.service.refine(id, " shorter ");
    expect(third.versions).toHaveLength(3);
    expect(third.versions[2]).toMatchObject({ instruction: "shorter" });
    expect(run.writes[2]).toMatchObject({
      base: "Text 2",
      instruction: "shorter",
    });
    await expect(run.service.refine(id, " ")).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });

  test("a regeneration goes on without a persona that is gone", async () => {
    const run = setup({ readable: false });
    const first = await run.service.generate({
      ...asked,
      personaId: String(run.persona?._id),
    });
    await run.service.regenerate(String(first._id));
    expect(run.writes[1]?.persona).toBeNull();
  });

  test("a generation holds at most thirty versions", async () => {
    const run = setup();
    const first = await run.service.generate(asked);
    const firstVersion = first.versions[0];
    if (!firstVersion) throw new Error("the generation has no version");
    await appMongo.db.generations.update(String(first._id), {
      versions: Array.from({ length: MAX_VERSIONS }, () => firstVersion),
    });
    await expect(
      run.service.regenerate(String(first._id)),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.versions-full" },
    });
  });

  test("another member's generation is not found", async () => {
    const mine = setup();
    const generation = await mine.service.generate(asked);
    const id = String(generation._id);
    const theirs = setup().service;
    for (const run of [
      () => theirs.find(id),
      () => theirs.regenerate(id),
      () => theirs.refine(id, "x"),
      () => theirs.rename(id, "x"),
      () => theirs.remove(id),
      () => theirs.apply({ id, versionIndex: 0, field: "greeting" }),
    ]) {
      await expect(run()).rejects.toMatchObject({
        extensions: { code: "generations.errors.not-found" },
      });
    }
    await expect(theirs.find("nope")).rejects.toMatchObject({
      extensions: { code: "generations.errors.not-found" },
    });
  });

  test("lists the history newest first, searches it, and pages", async () => {
    const run = setup();
    await run.service.generate({ ...asked, request: "Alpha story" });
    await run.service.generate({ ...asked, request: "Beta bio" });
    await run.service.generate({ ...asked, request: "Gamma story" });
    const all = await run.service.list({});
    expect(all.edges.map((e) => e.node.title)).toEqual([
      "Gamma story",
      "Beta bio",
      "Alpha story",
    ]);
    expect(all.totalCount).toBe(3);
    const found = await run.service.list({ search: "STORY" });
    expect(found.totalCount).toBe(2);
    const page = await run.service.list({ first: 2 });
    expect(page.edges).toHaveLength(2);
    expect(page.pageInfo.hasNextPage).toBe(true);
    const next = await run.service.list({
      first: 2,
      after: page.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => e.node.title)).toEqual(["Alpha story"]);
    await expect(
      run.service.list({ after: page.pageInfo.endCursor, search: "other" }),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.invalid-cursor" },
    });
  });

  test("renames, and deletes softly", async () => {
    const run = setup();
    const generation = await run.service.generate(asked);
    const id = String(generation._id);
    expect((await run.service.rename(id, " New name ")).title).toBe("New name");
    await expect(run.service.rename(id, "  ")).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    await expect(run.service.rename(id, "x".repeat(121))).rejects.toMatchObject(
      {
        extensions: { code: "validation.errors.invalid-input" },
      },
    );
    expect(await run.service.remove(id)).toBe(id);
    await expect(run.service.find(id)).rejects.toMatchObject({
      extensions: { code: "generations.errors.not-found" },
    });
    expect((await run.service.list({})).totalCount).toBe(0);
  });

  test("a mature text is refused for a persona that is not mature", async () => {
    const run = setup({ persona: { mature: false } });
    const generation = await run.service.generate({
      ...asked,
      personaId: String(run.persona?._id),
      mature: true,
    });
    await expect(
      run.service.apply({
        id: String(generation._id),
        versionIndex: 0,
        field: "greeting",
      }),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.mature-into-plain-persona" },
    });
    expect(run.applied).toHaveLength(0);
  });

  test("applies a version to the generation's persona or to another one", async () => {
    const run = setup();
    const generation = await run.service.generate({
      ...asked,
      personaId: String(run.persona?._id),
    });
    const id = String(generation._id);
    await run.service.apply({ id, versionIndex: 0, field: "greeting" });
    expect(run.applied[0]).toEqual({
      id: String(run.persona?._id),
      field: "greeting",
      text: "Text 1",
    });
    const other = new ObjectId().toHexString();
    await run.service.apply({
      id,
      versionIndex: 0,
      field: "tagline",
      personaId: other,
    });
    expect(run.applied[1]?.id).toBe(other);
  });

  test("an apply needs a persona, a real version, a text that fits, and a text kind", async () => {
    const run = setup();
    const generation = await run.service.generate(asked);
    const id = String(generation._id);
    await expect(
      run.service.apply({ id, versionIndex: 0, field: "greeting" }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    await expect(
      run.service.apply({
        id,
        versionIndex: 5,
        field: "greeting",
        personaId: String(run.persona?._id),
      }),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.version-not-found" },
    });
    const original = generation.versions[0];
    if (!original) throw new Error("the generation has no version");
    await appMongo.db.generations.update(id, {
      versions: [{ ...original, text: "x".repeat(501) }],
    });
    await expect(
      run.service.apply({
        id,
        versionIndex: 0,
        field: "greeting",
        personaId: String(run.persona?._id),
      }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    const image = await run.service.generate({
      ...asked,
      kind: "image-prompt",
    });
    await expect(
      run.service.apply({
        id: String(image._id),
        versionIndex: 0,
        field: "description",
        personaId: String(run.persona?._id),
      }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    expect(run.applied).toHaveLength(0);
  });

  test("a push racing a full history is refused, not lost", async () => {
    let fill: () => Promise<void> = async () => {};
    const run = setup({ during: () => fill() });
    const first = await run.service.generate(asked);
    const firstVersion = first.versions[0];
    if (!firstVersion) throw new Error("the generation has no version");
    const id = String(first._id);
    fill = async () => {
      await appMongo.db.generations.update(id, {
        versions: Array.from({ length: MAX_VERSIONS }, () => firstVersion),
      });
    };
    await expect(run.service.regenerate(id)).rejects.toMatchObject({
      extensions: { code: "generations.errors.versions-full" },
    });
    const after = await appMongo.db.generations.findById(id);
    expect(after?.versions).toHaveLength(MAX_VERSIONS);
  });

  test("Mode Play hides the mature generations and closes them", async () => {
    const viewer = viewerOf();
    const open = setup({ viewer });
    const plain = await open.service.generate({
      ...asked,
      request: "plain one",
    });
    const mature = await open.service.generate({
      ...asked,
      request: "mature one",
      mature: true,
    });
    const play = setup({ viewer, play: true });
    const listed = await play.service.list({});
    const ids = listed.edges.map((edge) => String(edge.node._id));
    expect(ids).toContain(String(plain._id));
    expect(ids).not.toContain(String(mature._id));
    await expect(play.service.find(String(mature._id))).rejects.toMatchObject({
      extensions: { code: "personas.errors.mature-play-mode" },
    });
    expect((await open.service.find(String(mature._id)))._id).toEqual(
      mature._id,
    );
  });
});
