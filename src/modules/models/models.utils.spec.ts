import { describe, expect, test } from "bun:test";
import { ollamaDown, ollamaUp } from "~/statuses";
import type { ModelDocument, ModelProvider } from "./models.model";
import {
  capabilitiesOf,
  defaultLabel,
  discoveredModel,
  failureCode,
  inCatalogueOrder,
  isAvailable,
  OLLAMA_CONTEXT_WINDOW,
  ollamaId,
  oncePerMinute,
  priceOf,
  realName,
  shortLabel,
  undiscovered,
  viewOf,
} from "./models.utils";

const claude = {
  _id: "claude-sonnet-5-5",
  provider: "anthropic",
  providerModel: "claude-sonnet-5-5",
  label: "Claude Sonnet 5.5",
  capabilities: ["tools", "vision", "thinking", "webSearch"],
  contextWindow: 200_000,
  enabled: true,
  prices: null,
  unfiltered: false,
} as ModelDocument;

const qwen = {
  _id: "ollama:qwen3:14b",
  provider: "ollama",
  providerModel: "qwen3:14b",
  label: "Qwen3 14B",
  capabilities: ["tools"],
  contextWindow: 32_768,
  enabled: true,
  prices: null,
} as ModelDocument;

describe("models utils", () => {
  test("an Ollama id keeps the installed name, tag included", () => {
    expect(ollamaId("qwen3:14b")).toBe("ollama:qwen3:14b");
  });

  test("Ollama's capabilities map to the three the catalogue knows", () => {
    expect(
      capabilitiesOf([
        "completion",
        "thinking",
        "tools",
        "vision",
        "embedding",
      ]),
    ).toEqual(["tools", "vision", "thinking"]);
    expect(capabilitiesOf(undefined)).toEqual([]);
  });

  test("a discovered model is disabled, free and named by its short label", () => {
    const found = discoveredModel({
      name: "llava:7b",
      size: 1,
      family: "llava",
      capabilities: ["vision"],
    });
    expect(found).toEqual({
      _id: "ollama:llava:7b",
      provider: "ollama",
      providerModel: "llava:7b",
      label: "llava 7b",
      capabilities: ["vision"],
      contextWindow: OLLAMA_CONTEXT_WINDOW,
      enabled: false,
      prices: null,
    });
  });

  test("only the installed models the catalogue lacks are undiscovered", () => {
    const installed = ollamaUp(["a:1", "b:2"]).models;
    const found = undiscovered(installed, new Set(["ollama:a:1"]));
    expect(found.map((model) => model._id)).toEqual(["ollama:b:2"]);
  });

  test("Claude is always available, Ollama only while seen installed", () => {
    expect(isAvailable(claude, undefined)).toBe(true);
    expect(isAvailable(qwen, undefined)).toBe(false);
    expect(isAvailable(qwen, ollamaDown)).toBe(false);
    expect(isAvailable(qwen, ollamaUp(["other:1"]))).toBe(false);
    expect(isAvailable(qwen, ollamaUp(["qwen3:14b"]))).toBe(true);
  });

  test("a price is the document's, else the adapter's table, else none", () => {
    expect(priceOf(claude)).toMatchObject({ input: 2, output: 10 });
    expect(priceOf({ ...claude, prices: { input: 1, output: 3 } })).toEqual({
      input: 1,
      output: 3,
    });
    expect(priceOf({ ...claude, providerModel: "claude-unknown" })).toBeNull();
    expect(priceOf({ ...qwen, prices: { input: 1, output: 3 } })).toBeNull();
  });

  test("a dated snapshot id resolves to its model's price", () => {
    expect(
      priceOf({ ...claude, providerModel: "claude-sonnet-5-5-20261101" }),
    ).toMatchObject({ input: 2, output: 10 });
  });

  test("an id the table lacks, or an inherited property name, has no price", () => {
    for (const providerModel of [
      "claude-unknown-20261101",
      "constructor",
      "toString",
      "__proto__",
    ]) {
      expect(priceOf({ ...claude, providerModel })).toBeNull();
    }
  });

  test("a failure is logged once a minute per name, by its code", () => {
    const said: string[] = [];
    let now = 0;
    const log = oncePerMinute(
      (m) => said.push(m),
      () => now,
    );
    log("a", "one");
    log("a", "two");
    log("b", "other");
    now = 60_000;
    log("a", "three");
    expect(said).toEqual(["one", "other", "three"]);
    expect(
      failureCode(Object.assign(new Error("x"), { code: "TIMEOUT" })),
    ).toBe("TIMEOUT");
    expect(failureCode(new TypeError("x"))).toBe("TypeError");
    expect(failureCode("boom")).toBe("unknown");
  });

  test("the view speaks the schema's enums and prices", () => {
    expect(viewOf(claude, undefined)).toEqual({
      id: "claude-sonnet-5-5",
      provider: "ANTHROPIC",
      label: "Claude Sonnet 5.5",
      name: "Claude Sonnet 5.5",
      capabilities: ["TOOLS", "VISION", "THINKING", "WEB_SEARCH"],
      contextWindow: 200_000,
      available: true,
      enabled: true,
      unfiltered: false,
      usage: "BOTH",
      inputPrice: 2,
      outputPrice: 10,
      promptNote: null,
      samplers: null,
    });
    expect(viewOf(qwen, undefined)).toMatchObject({
      provider: "OLLAMA",
      available: false,
      inputPrice: null,
      outputPrice: null,
    });
  });

  test("an Ollama model's samplers are the default until some are stored", () => {
    expect(viewOf(qwen, undefined).samplers?.temperature).toEqual({
      value: 0.9,
      default: 0.9,
      isDefault: true,
      min: 0,
      max: 2,
    });
    const tuned = { ...qwen, samplers: { minP: 0.2 } } as ModelDocument;
    expect(viewOf(tuned, undefined).samplers?.minP).toMatchObject({
      value: 0.2,
      isDefault: false,
    });
  });

  test("Claude comes first, then each provider by name", () => {
    const other = { ...qwen, _id: "ollama:a", label: "A" } as ModelDocument;
    const sorted = [qwen, other, claude].sort(inCatalogueOrder);
    expect(sorted.map((model) => model._id)).toEqual([
      "claude-sonnet-5-5",
      "ollama:a",
      "ollama:qwen3:14b",
    ]);
  });
});

describe("shortLabel", () => {
  test("drops the Hugging Face prefix, the build noise and the quantisation tag", () => {
    expect(
      shortLabel(
        "hf.co/mradermacher/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-llamacppfixed-GGUF:Q4_K_M",
      ),
    ).toBe("Huihui Mistral Small 3.2 24B abliterated");
  });

  test("keeps a size tag and a short name readable", () => {
    expect(shortLabel("qwen3.8:27b")).toBe("qwen3.8 27b");
    expect(shortLabel("llama3:q8_0")).toBe("llama3");
    expect(shortLabel("mistral")).toBe("mistral");
  });

  test("cuts at 40 characters on a word boundary, and never returns nothing", () => {
    const long = shortLabel(
      "hf.co/o/Alpha-Beta-Gamma-Delta-Epsilon-Zeta-Eta-Theta-Iota:Q8_0",
    );
    expect(long).toBe("Alpha Beta Gamma Delta Epsilon Zeta Eta");
    expect(shortLabel("a".repeat(60))).toHaveLength(40);
    expect(shortLabel("hf.co/o/GGUF")).toBe("hf.co/o/GGUF");
  });
});

describe("defaultLabel", () => {
  test("gives a known family its house name and any other model its short label", () => {
    expect(defaultLabel("claude-opus-5-5")).toBe("Ruxia Pro");
    expect(defaultLabel("claude-sonnet-5-5")).toBe("Ruxia");
    expect(defaultLabel("claude-haiku-5-5")).toBe("Ruxia Rapide");
    expect(defaultLabel("qwen3.8:27b")).toBe("Ruxia Libre");
    expect(
      defaultLabel(
        "hf.co/o/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-llamacppfixed-GGUF:Q4_K_M",
      ),
    ).toBe("Ruxia Libre+");
    expect(defaultLabel("llava:7b")).toBe("llava 7b");
  });
});

describe("realName", () => {
  const cases: [ModelProvider, string, string][] = [
    ["ollama", "hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q6_K", "Cydonia 24B"],
    ["ollama", "hf.co/TheDrummer/Cydonia-24B-v4.3-GGUF:Q4_K_M", "Cydonia 24B"],
    [
      "ollama",
      "hf.co/llmfan46/gemma-4-31B-it-uncensored-heretic-v2-GGUF:Q4_K_M",
      "Gemma 4 31B",
    ],
    ["ollama", "qwen3.8:27b", "Qwen 3.8 27B"],
    [
      "ollama",
      "hf.co/huihui-ai/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-GGUF:Q4_K_M",
      "Mistral Small 3.2 24B",
    ],
    ["anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"],
    ["anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["anthropic", "claude-opus-5-5", "Claude Opus 5.5"],
    ["ollama", "llava:7b", "Llava 7B"],
    ["ollama", "mystery", "Mystery"],
  ];
  for (const [provider, tag, expected] of cases)
    test(`${tag} is ${expected}`, () => {
      expect(realName(provider, tag)).toBe(expected);
    });
});
