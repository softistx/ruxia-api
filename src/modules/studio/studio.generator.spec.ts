import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import type { Viewer } from "../../auth/viewer";
import { Throttled } from "../../limits/ports";
import type { ModelDocument } from "../models";
import { draftUnavailable } from "../personas";
import { StudioGenerator } from "./studio.generator";

const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const model = { provider: "anthropic" } as ModelDocument;
const viewer = { id: "ada", locale: "en" } as Viewer;
const codeOf = (error: unknown) =>
  (error as { extensions?: { code?: string } }).extensions?.code;

function setup(
  script: Parameters<typeof fakeModel>[0],
  options: { model?: ModelDocument | null; limit?: () => Promise<void> } = {},
) {
  const spent: unknown[] = [];
  const warned: string[] = [];
  const generator = new StudioGenerator(
    {
      requireAvailable: async () => model,
      firstUnfiltered: async () => null,
      firstAvailable: async () =>
        options.model === undefined ? model : options.model,
    },
    { personaGeneratorModelId: async () => null },
    { requireWithin: async () => {} },
    { record: async (_model, used) => void spent.push(used) },
    () => options.limit ?? (async () => {}),
    { adapterFor: () => fakeModel(script) },
    viewer,
    (message) => warned.push(message),
  );
  return { generator, spent, warned };
}

const refusal = async (run: () => Promise<unknown>) =>
  run().then(
    () => undefined,
    (error: unknown) => codeOf(error),
  );

describe("StudioGenerator", () => {
  test("answers the fields of the kind, trimmed, and records the spend", async () => {
    const { generator, spent } = setup([
      { object: { name: "  Recap  ", body: "Hi {first}" }, usage },
    ]);
    expect(
      await generator.generate({ kind: "template", brief: "a recap" }),
    ).toEqual({ name: "Recap", body: "Hi {first}" });
    expect(spent).toHaveLength(1);
  });

  test("is unavailable when no model can write", async () => {
    const { generator } = setup([], { model: null });
    expect(
      await refusal(() => generator.generate({ kind: "skill", brief: "b" })),
    ).toBe("studio.errors.unavailable");
    expect(draftUnavailable).toBeDefined();
  });

  test("refuses a brief that pairs sexual content with a minor, before any model call", async () => {
    const { generator, spent } = setup([]);
    expect(
      await refusal(() =>
        generator.generate({
          kind: "assistant",
          brief: "a sexual story about a 12 year old child",
        }),
      ),
    ).toBe("studio.errors.minor-content");
    expect(spent).toHaveLength(0);
  });

  test("a model answer that does not fit is generation-failed, with a content-free warning", async () => {
    const { generator, warned } = setup([{ object: { unrelated: 1 }, usage }]);
    expect(
      await refusal(() => generator.generate({ kind: "skill", brief: "b" })),
    ).toBe("studio.errors.generation-failed");
    expect(warned).toHaveLength(1);
    expect(warned[0]).not.toContain("unrelated");
  });

  test("the drafts limit maps to too-many-drafts", async () => {
    const { generator } = setup([], {
      limit: async () => {
        throw new Throttled("drafts", 120);
      },
    });
    expect(
      await refusal(() => generator.generate({ kind: "skill", brief: "b" })),
    ).toBe("studio.errors.too-many-drafts");
  });
});
