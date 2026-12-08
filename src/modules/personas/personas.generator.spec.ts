import { describe, expect, test } from "bun:test";
import type { ModelDocument } from "../models";
import { generatorFor } from "./personas.generator";

const model = (id: string) => ({ _id: id }) as unknown as ModelDocument;

const deps = (chosen: string | null, known: Record<string, ModelDocument>) => ({
  models: {
    requireAvailable: async (id: string) => {
      const found = known[id];
      if (!found) throw new Error("unavailable");
      return found;
    },
    firstEnabled: async () => Object.values(known)[0] ?? null,
  },
  settings: { personaGeneratorModelId: async () => chosen },
});

const warn = () => {};

describe("generatorFor", () => {
  test("takes the administrators' choice", async () => {
    const known = { a: model("a"), b: model("b") };
    expect((await generatorFor(deps("b", known), warn))._id).toBe("b");
  });

  test("falls back to the first enabled model", async () => {
    const known = { b: model("b") };
    expect((await generatorFor(deps("gone", known), warn))._id).toBe("b");
    expect((await generatorFor(deps(null, known), warn))._id).toBe("b");
  });

  test("without any model it is unavailable", async () => {
    await expect(generatorFor(deps(null, {}), warn)).rejects.toThrow();
  });

  test("a picked model is used, never replaced when unavailable", async () => {
    const known = { a: model("a"), b: model("b") };
    expect((await generatorFor(deps("b", known), warn, "a"))._id).toBe("a");
    await expect(
      generatorFor(deps("b", known), warn, "gone"),
    ).rejects.toThrow();
  });
});
