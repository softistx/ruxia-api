import { describe, expect, test } from "bun:test";
import { AiError, type Usage } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import type { Viewer } from "../../../auth/viewer";
import { Throttled } from "../../../limits/ports";
import type { ModelDocument } from "../../models";
import {
  adultNotConfirmed,
  minorContent,
} from "../../personas/personas.errors";
import { TRANSLATION_MARK } from "../generations.rules";
import { GenerationWriter, type Write } from "./generation-writer.service";

const usage = { inputTokens: 10, outputTokens: 5 } as Usage;
const local = {
  _id: "local",
  provider: "ollama",
  providerModel: "x",
  unfiltered: true,
} as unknown as ModelDocument;
const viewer = { id: "u1", locale: "fr" } as Viewer;

function setup(
  script: Parameters<typeof fakeModel>[0],
  options: {
    picked?: ModelDocument;
    limit?: () => Promise<void>;
    openable?: () => Promise<void>;
    play?: boolean;
  } = {},
) {
  const model = fakeModel(script);
  const spent: Usage[] = [];
  const stopped: string[] = [];
  const warnings: string[] = [];
  const writer = new GenerationWriter(
    {
      requireAvailable: async () => options.picked ?? local,
      firstUnfiltered: async () => local,
    },
    { personaGeneratorModelId: async () => null },
    { requireWithin: async (provider) => void stopped.push(provider) },
    { record: async (_, spend) => void spent.push(spend) },
    () => options.limit ?? (async () => {}),
    { adapterFor: () => model },
    {
      requireOpenable: options.openable ?? (async () => {}),
      requireNoMinorContent: (texts) => {
        if (texts.some((text) => text?.includes("MINOR"))) throw minorContent();
      },
    },
    options.play ?? false,
    viewer,
    (message) => warnings.push(message),
  );
  return { writer, model, spent, stopped, warnings };
}

const asked: Write = {
  kind: "text",
  mature: false,
  creativity: "balanced",
  modelId: null,
  request: "A bio for a baker",
  persona: null,
};

describe("GenerationWriter in Mode Play", () => {
  const filtered = {
    ...local,
    _id: "cloud",
    unfiltered: false,
  } as ModelDocument;

  test("refuses a picked unfiltered model", async () => {
    const run = setup([{ text: "x", usage }], { play: true });
    await expect(
      run.writer.write({ ...asked, modelId: "local" }),
    ).rejects.toMatchObject({
      extensions: { code: "conversations.errors.model-play-mode" },
    });
  });

  test("never falls back to the unfiltered default", async () => {
    const run = setup([{ text: "x", usage }], { play: true });
    await expect(run.writer.write(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });

  test("writes with a picked filtered model, refuses mature", async () => {
    const run = setup([{ text: "Ok.", usage }], {
      play: true,
      picked: filtered,
    });
    await run.writer.write({ ...asked, modelId: "cloud" });
    await expect(
      run.writer.write({ ...asked, modelId: "cloud", mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.mature-play-mode" },
    });
  });
});

describe("GenerationWriter", () => {
  test("writes a text with the creativity's temperature and counts one message", async () => {
    const run = setup([{ text: " Mira bakes. ", usage }]);
    const written = await run.writer.write(asked);
    expect(written).toMatchObject({
      modelId: "local",
      text: "Mira bakes.",
      translation: null,
    });
    expect(run.model.requests[0]?.temperature).toBe(0.7);
    expect(run.spent).toHaveLength(1);
    expect(run.stopped).toEqual(["ollama"]);
  });

  test("an image prompt carries its translation", async () => {
    const run = setup([
      { text: `A knight\n${TRANSLATION_MARK}\nUn chevalier`, usage },
    ]);
    const written = await run.writer.write({ ...asked, kind: "image-prompt" });
    expect(written).toMatchObject({
      text: "A knight",
      translation: "Un chevalier",
    });
    expect(JSON.stringify(run.model.requests[0]?.system)).toContain("French");
  });

  test("a refinement sends the current text and the instruction", async () => {
    const run = setup([{ text: "Shorter.", usage }]);
    await run.writer.write({ ...asked, base: "Long text", instruction: "cut" });
    const sent = JSON.stringify(run.model.requests[0]?.messages);
    expect(sent).toContain("Long text");
    expect(sent).toContain("cut");
  });

  test("retries once on an empty answer and sums the usage", async () => {
    const run = setup([
      { text: "  ", usage },
      { text: "Ok.", usage },
    ]);
    await run.writer.write(asked);
    expect(run.model.requests).toHaveLength(2);
    expect(run.spent).toHaveLength(1);
    expect(run.spent[0]?.inputTokens).toBe(20);
  });

  test("two empty answers are draft-failed, still counted once", async () => {
    const run = setup([
      { text: "", usage },
      { text: "", usage },
    ]);
    await expect(run.writer.write(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-failed" },
    });
    expect(run.spent).toHaveLength(1);
  });

  test("a provider error is draft-failed and counts nothing", async () => {
    const run = setup([{ error: new AiError("INVALID_REQUEST", "boom") }]);
    await expect(run.writer.write(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-failed" },
    });
    expect(run.spent).toHaveLength(0);
  });

  test("the hourly limit refuses before any call", async () => {
    const run = setup([{ text: "x", usage }], {
      limit: async () => {
        throw new Throttled("drafts", 120);
      },
    });
    await expect(run.writer.write(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.too-many-drafts" },
    });
    expect(run.model.requests).toHaveLength(0);
  });

  test("a mature text passes the maturity gate first", async () => {
    const run = setup([{ text: "x", usage }], {
      openable: async () => {
        throw adultNotConfirmed();
      },
    });
    await expect(
      run.writer.write({ ...asked, mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.adult-not-confirmed" },
    });
    expect(run.model.requests).toHaveLength(0);
  });

  test("sexual content with a minor is refused in the request and in the text", async () => {
    const input = setup([{ text: "x", usage }]);
    await expect(
      input.writer.write({ ...asked, request: "MINOR" }),
    ).rejects.toBeDefined();
    expect(input.model.requests).toHaveLength(0);
    const output = setup([{ text: "a MINOR text", usage }]);
    await expect(output.writer.write(asked)).rejects.toBeDefined();
    expect(output.spent).toHaveLength(1);
  });
});
