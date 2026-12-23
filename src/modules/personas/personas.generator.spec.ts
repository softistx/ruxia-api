import { describe, expect, test } from "bun:test";
import type { OllamaStatus } from "@softistx/ai-ollama";
import { memoryStatuses, ollamaDown, ollamaUp } from "~/statuses";
import type { AppMongo } from "../../config/db";
import { type ModelDocument, ModelsService } from "../models";
import { generatorFor } from "./personas.generator";

const model = (id: string, unfiltered: boolean) =>
  ({ _id: id, unfiltered }) as unknown as ModelDocument;

const deps = (chosen: string | null, known: Record<string, ModelDocument>) => ({
  models: {
    requireAvailable: async (id: string) => {
      const found = known[id];
      if (!found) throw new Error("unavailable");
      return found;
    },
    firstUnfiltered: async () =>
      Object.values(known).find((m) => m.unfiltered === true) ?? null,
    firstAvailable: async () =>
      Object.values(known).find((m) => m.unfiltered !== true) ?? null,
  },
  settings: { personaGeneratorModelId: async () => chosen },
});

const warn = () => {};

describe("generatorFor", () => {
  test("takes the administrators' choice", async () => {
    const known = { a: model("a", false), b: model("b", true) };
    expect((await generatorFor(deps("a", known), false, warn))._id).toBe("a");
  });

  test("a text that is not mature falls back to a filtered model only", async () => {
    const known = { b: model("b", true), c: model("c", false) };
    expect((await generatorFor(deps("gone", known), false, warn))._id).toBe(
      "c",
    );
    await expect(
      generatorFor(deps("gone", { b: model("b", true) }), false, warn),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });

  test("a mature text falls back to the first unfiltered local model", async () => {
    const known = { c: model("c", false), b: model("b", true) };
    expect((await generatorFor(deps("gone", known), true, warn))._id).toBe("b");
  });

  test("a mature text moves off a filtered model", async () => {
    const known = { a: model("a", false), b: model("b", true) };
    expect((await generatorFor(deps("a", known), true, warn))._id).toBe("b");
  });

  test("without any model it is unavailable", async () => {
    await expect(generatorFor(deps(null, {}), false, warn)).rejects.toThrow();
  });

  test("a picked model is used, and refused when filtered for mature", async () => {
    const known = { a: model("a", false), b: model("b", true) };
    expect((await generatorFor(deps(null, known), false, warn, "a"))._id).toBe(
      "a",
    );
    await expect(
      generatorFor(deps(null, known), true, warn, "a"),
    ).rejects.toThrow();
  });
});

// The fallback over the real catalogue service: nothing chosen, nothing marked
// unfiltered.
const catalogued = (provider: "anthropic" | "ollama", id: string) =>
  ({
    _id: id,
    label: id,
    provider,
    providerModel: id,
    enabled: true,
  }) as unknown as ModelDocument;

const catalogue = (found: ModelDocument[], status: OllamaStatus) => ({
  models: new ModelsService(
    {
      db: {
        models: {
          findMany: async ({ filter }: { filter: { unfiltered?: boolean } }) =>
            found.filter((m) => !filter.unfiltered || m.unfiltered === true),
        },
      },
    } as unknown as Pick<AppMongo, "db">,
    memoryStatuses(status),
    () => {},
  ),
  settings: { personaGeneratorModelId: async () => null },
});

describe("generatorFor with no unfiltered model", () => {
  const haiku = catalogued("anthropic", "haiku");
  const local = catalogued("ollama", "local");

  test("skips an offline Ollama server for Claude", async () => {
    const deps = catalogue([local, haiku], ollamaDown);
    expect((await generatorFor(deps, false, warn))._id).toBe("haiku");
  });

  test("takes a local model first while Ollama answers, in play too", async () => {
    const deps = catalogue([haiku, local], ollamaUp(["local"]));
    expect((await generatorFor(deps, false, warn))._id).toBe("local");
    const played = await generatorFor(deps, false, warn, null, true);
    expect(played._id).toBe("local");
  });

  test("never gives an unfiltered model for a text that is not mature", async () => {
    const unfiltered = { ...catalogued("ollama", "raw"), unfiltered: true };
    const up = ollamaUp(["raw"]);
    await expect(
      generatorFor(catalogue([unfiltered], up), false, warn),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
    const mature = await generatorFor(catalogue([unfiltered], up), true, warn);
    expect(mature._id).toBe("raw");
  });

  test("skips an offline unfiltered model for a mature text", async () => {
    const unfiltered = { ...catalogued("ollama", "raw"), unfiltered: true };
    await expect(
      generatorFor(catalogue([unfiltered], ollamaDown), true, warn),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });

  test("is unavailable with nothing enabled, and for a mature text", async () => {
    await expect(
      generatorFor(catalogue([], ollamaDown), false, warn),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
    await expect(
      generatorFor(catalogue([haiku], ollamaDown), true, warn),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });
});
