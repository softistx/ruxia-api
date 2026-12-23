import { describe, expect, test } from "bun:test";
import { AiError, type Usage } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import type { Viewer } from "../../../auth/viewer";
import { Throttled } from "../../../limits/ports";
import type { ModelDocument } from "../../models";
import type { PersonaDocument } from "../models";
import {
  adultNotConfirmed,
  matureModelFiltered,
  minorContent,
} from "../personas.errors";
import { DraftsService } from "./drafts.service";

const usage = { inputTokens: 10, outputTokens: 5 } as Usage;
const draftJson = JSON.stringify({
  name: "Mira",
  tagline: "Stargazer",
  age: 30,
  description: "Appearance: tall.",
  scenario: "",
  greeting: "Hello",
  suggestedType: "companion",
  suggestedReplyLength: "normal",
  suggestedRoleplay: false,
});
const local = {
  _id: "local",
  provider: "ollama",
  providerModel: "x",
  unfiltered: true,
} as unknown as ModelDocument;
const filtered = {
  ...local,
  _id: "cloud",
  provider: "anthropic",
  unfiltered: false,
} as unknown as ModelDocument;
const plain = {
  ...local,
  _id: "plain",
  unfiltered: false,
} as unknown as ModelDocument;
const viewer = { id: "u1", locale: "en", superAdmin: true } as Viewer;

function setup(
  script: Parameters<typeof fakeModel>[0],
  options: {
    chosen?: ModelDocument | null;
    first?: ModelDocument | null;
    available?: ModelDocument | null;
    limit?: () => Promise<void>;
    openable?: () => Promise<void>;
    persona?: Partial<PersonaDocument>;
    play?: boolean;
    superAdmin?: boolean;
  } = {},
) {
  const model = fakeModel(script);
  const spent: Usage[] = [];
  const stopped: string[] = [];
  const warnings: string[] = [];
  const first = "first" in options ? options.first : local;
  const available = "available" in options ? options.available : plain;
  const service = new DraftsService(
    {
      requireAvailable: async () => {
        if (options.chosen == null) throw new Error("unavailable");
        return options.chosen;
      },
      firstUnfiltered: async () => first ?? null,
      firstAvailable: async () => available ?? null,
    },
    { personaGeneratorModelId: async () => (options.chosen ? "chosen" : null) },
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
    async () =>
      ({
        name: "Old",
        tagline: "",
        age: 40,
        description: "d",
        scenario: null,
        greeting: null,
        type: "assistant",
        mature: false,
        ...options.persona,
      }) as PersonaDocument,
    options.play ?? false,
    { ...viewer, superAdmin: options.superAdmin ?? true } as Viewer,
    (message) => warnings.push(message),
  );
  return { service, model, spent, stopped, warnings };
}

const asked = {
  prompt: "a stargazer",
  type: "companion",
  mature: false,
  creativity: "balanced",
} as const;

describe("DraftsService in Mode Play", () => {
  test("never falls back to an unfiltered model", async () => {
    const run = setup([{ text: draftJson, usage }], {
      play: true,
      chosen: null,
      first: local,
      available: null,
    });
    await expect(run.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });

  test("uses a filtered chosen model, and refuses a mature draft", async () => {
    const run = setup([{ text: draftJson, usage }], {
      play: true,
      chosen: filtered,
    });
    await run.service.generate(asked);
    expect(run.stopped).toEqual(["anthropic"]);
    await expect(
      run.service.generate({ ...asked, mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.mature-play-mode" },
    });
  });

  test("skips an unfiltered chosen model", async () => {
    const run = setup([{ text: draftJson, usage }], {
      play: true,
      chosen: local,
      available: null,
    });
    await expect(run.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });
});

describe("DraftsService", () => {
  test("generates a draft with the creativity's temperature, and counts one message", async () => {
    const run = setup([{ text: draftJson, usage }]);
    const draft = await run.service.generate(asked);
    expect(draft).toMatchObject({ name: "Mira", suggestedType: "companion" });
    expect(run.model.requests[0]?.temperature).toBe(0.7);
    expect(run.spent).toHaveLength(1);
    expect(run.stopped).toEqual(["ollama"]);
  });

  test("retries once on invalid JSON, feeding the problem back, and sums the usage", async () => {
    const run = setup([
      { text: "not json", usage },
      { text: draftJson, usage },
    ]);
    await run.service.generate(asked);
    expect(run.model.requests).toHaveLength(2);
    expect(run.spent).toHaveLength(1);
    expect(run.spent[0]?.inputTokens).toBe(20);
  });

  test("two invalid answers are draft-failed, still counted once", async () => {
    const run = setup([
      { text: "no", usage },
      { text: "still no", usage },
    ]);
    await expect(run.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-failed" },
    });
    expect(run.spent).toHaveLength(1);
    expect(run.warnings.join()).not.toContain("still no");
  });

  test("a provider error is draft-failed and counts nothing", async () => {
    const run = setup([{ error: new AiError("INVALID_REQUEST", "boom") }]);
    await expect(run.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-failed" },
    });
    expect(run.spent).toHaveLength(0);
  });

  test("refines a previous draft only with an instruction", async () => {
    const run = setup([{ text: draftJson, usage }]);
    await expect(
      run.service.generate({ ...asked, previousDraft: { name: "Mira" } }),
    ).rejects.toBeDefined();
    await run.service.generate({
      ...asked,
      previousDraft: { name: "Mira" },
      instruction: "older",
    });
    expect(JSON.stringify(run.model.requests[0]?.messages)).toContain("older");
  });

  test("an empty prompt is refused before any model call", async () => {
    const run = setup([{ text: draftJson, usage }]);
    await expect(
      run.service.generate({ ...asked, prompt: "  " }),
    ).rejects.toBeDefined();
    expect(run.model.requests).toHaveLength(0);
  });

  test("the throttle's refusal is too-many-drafts, before any call", async () => {
    const run = setup([{ text: draftJson, usage }], {
      limit: async () => {
        throw new Throttled("drafts", 120);
      },
    });
    await expect(run.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.too-many-drafts" },
    });
    expect(run.model.requests).toHaveLength(0);
  });

  test("uses the admin's model, else the first unfiltered local one, else is unavailable", async () => {
    const chosen = {
      ...local,
      _id: "chosen",
      provider: "anthropic",
    } as unknown as ModelDocument;
    const withChoice = setup([{ text: draftJson, usage }], { chosen });
    await withChoice.service.generate(asked);
    expect(withChoice.stopped).toEqual(["anthropic"]);
    const none = setup([{ text: draftJson, usage }], { available: null });
    await expect(none.service.generate(asked)).rejects.toMatchObject({
      extensions: { code: "personas.errors.draft-unavailable" },
    });
  });

  test("a mature draft passes the maturity gates and needs an unfiltered model", async () => {
    const closed = setup([{ text: draftJson, usage }], {
      openable: async () => {
        throw adultNotConfirmed();
      },
    });
    await expect(
      closed.service.generate({ ...asked, mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.adult-not-confirmed" },
    });
    expect(closed.model.requests).toHaveLength(0);
    const swapped = setup([{ text: draftJson, usage }], { chosen: filtered });
    await swapped.service.generate({ ...asked, mature: true });
    expect(swapped.stopped).toEqual(["ollama"]);
    const stuck = setup([{ text: draftJson, usage }], {
      chosen: filtered,
      first: null,
    });
    await expect(
      stuck.service.generate({ ...asked, mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: matureModelFiltered().extensions["code"] },
    });
  });

  test("sexual content with a minor is refused in the input and in the draft", async () => {
    const run = setup([{ text: draftJson.replace("Hello", "MINOR"), usage }]);
    await expect(
      run.service.generate({ ...asked, prompt: "MINOR" }),
    ).rejects.toBeDefined();
    expect(run.model.requests).toHaveLength(0);
    await expect(run.service.generate(asked)).rejects.toBeDefined();
  });

  test("improves the persona's fields, keeping its own mature flag", async () => {
    const run = setup([{ text: draftJson, usage }], {
      persona: { mature: false, type: "assistant" },
    });
    await run.service.improve({
      personaId: "p1",
      instruction: "warmer",
      creativity: "faithful",
    });
    const request = run.model.requests[0];
    expect(request?.temperature).toBe(0.3);
    expect(JSON.stringify(request?.messages)).toContain("Old");
    expect(JSON.stringify(request?.messages)).toContain("warmer");
  });
});

test("a companion or mature draft is not found for anyone but a super admin", async () => {
  const run = setup([], { superAdmin: false });
  await expect(run.service.generate(asked)).rejects.toMatchObject({
    extensions: { code: "personas.errors.not-found" },
  });
  await expect(
    run.service.generate({ ...asked, type: "assistant", mature: true }),
  ).rejects.toMatchObject({
    extensions: { code: "personas.errors.not-found" },
  });
});
