import { describe, expect, test } from "bun:test";
import type { ModelDocument } from "../models";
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
  },
  settings: { personaGeneratorModelId: async () => chosen },
});

const warn = () => {};

describe("generatorFor", () => {
  test("takes the administrators' choice", async () => {
    const known = { a: model("a", false), b: model("b", true) };
    expect((await generatorFor(deps("a", known), false, warn))._id).toBe("a");
  });

  test("falls back to the first unfiltered local model", async () => {
    const known = { b: model("b", true) };
    expect((await generatorFor(deps("gone", known), false, warn))._id).toBe(
      "b",
    );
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
