import { describe, expect, test } from "bun:test";
import type { ModelAdapter, ModelEvent } from "@softistx/ai-core";
import {
  cappedSearches,
  serverAdapters,
  withReplyLength,
  withRoleplay,
} from "./conversations.adapters";
import { WEB_SEARCH_MAX_USES } from "./conversations.utils";

const adapters = serverAdapters({
  anthropicKey: "key",
  ollamaBaseUrl: "http://ollama.test:11434",
});

describe("serverAdapters", () => {
  test("a Claude model is called through the Anthropic adapter", () => {
    const adapter = adapters.adapterFor({
      provider: "anthropic",
      providerModel: "claude-sonnet-5-5",
      contextWindow: 200_000,
    });
    expect(adapter).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
    });
  });

  test("an Ollama model is called through the Ollama adapter", () => {
    const adapter = adapters.adapterFor({
      provider: "ollama",
      providerModel: "qwen3:14b",
      contextWindow: 32_768,
    });
    expect(adapter).toMatchObject({ provider: "ollama", model: "qwen3:14b" });
  });

  test("works without a key or a server, failing only when called", () => {
    const bare = serverAdapters({
      anthropicKey: undefined,
      ollamaBaseUrl: undefined,
    });
    expect(
      bare.adapterFor({
        provider: "anthropic",
        providerModel: "claude-haiku-5-5",
        contextWindow: 200_000,
      }).model,
    ).toBe("claude-haiku-5-5");
  });
});

// The body of the request a model's adapter sends: the provider answers 400 so
// that nothing is retried and the stream ends.
async function sentBody(
  call: { webSearch?: boolean } | undefined,
  provider: "anthropic" | "ollama",
) {
  let body: Record<string, unknown> = {};
  const spy = serverAdapters({
    anthropicKey: "key",
    ollamaBaseUrl: "http://ollama.test:11434",
    fetch: (async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return Response.json(
        {
          type: "error",
          error: { type: "invalid_request_error", message: "x" },
        },
        { status: 400 },
      );
    }) as typeof fetch,
  });
  const adapter = spy.adapterFor(
    {
      provider,
      providerModel:
        provider === "anthropic" ? "claude-sonnet-5-5" : "qwen3:14b",
      contextWindow: 32_768,
    },
    call,
  );
  try {
    for await (const _ of adapter.stream(
      {
        messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }],
      },
      new AbortController().signal,
    )) {
      // The provider's refusal ends the stream.
    }
  } catch {
    // Only the request matters here.
  }
  return body;
}

describe("serverAdapters: web search", () => {
  test("a Claude model asked to search is given the provider's search tool, capped", async () => {
    const body = await sentBody({ webSearch: true }, "anthropic");
    expect(body["tools"]).toEqual([
      expect.objectContaining({
        name: "web_search",
        max_uses: WEB_SEARCH_MAX_USES,
      }),
    ]);
  });

  test("a Claude call that does not ask (the titles, the summaries) has no server tool", async () => {
    expect((await sentBody(undefined, "anthropic"))["tools"]).toBeUndefined();
    expect(
      (await sentBody({ webSearch: false }, "anthropic"))["tools"],
    ).toBeUndefined();
  });

  test("an Ollama model gets no server tool: its search is a tool of the run", async () => {
    const body = await sentBody({ webSearch: true }, "ollama");
    expect(JSON.stringify(body)).not.toContain("web_search");
  });
});

describe("cappedSearches: the run-level cap of billed searches", () => {
  const model = {
    provider: "anthropic" as const,
    providerModel: "claude-sonnet-5-5",
    contextWindow: 200_000,
  };
  const request = { messages: [], system: [], tools: [] } as never;

  // Adapters that report `billed` searches per call and record each call's options.
  function recording(billed: number) {
    const calls: { webSearch?: boolean; maxSearches?: number }[] = [];
    return {
      calls,
      adapters: {
        adapterFor: (_model: unknown, call = {}) => {
          calls.push(call);
          const adapter: ModelAdapter = {
            provider: "anthropic",
            model: model.providerModel,
            async *stream(): AsyncGenerator<ModelEvent> {
              yield {
                type: "usage",
                usage: {
                  inputTokens: 1,
                  outputTokens: 1,
                  cacheReadTokens: 0,
                  cacheWriteTokens: 0,
                  webSearches: billed,
                },
              };
              yield { type: "finish", reason: "tool-use" };
            },
          };
          return adapter;
        },
      },
    };
  }
  const drain = async (adapter: ModelAdapter) => {
    for await (const _ of adapter.stream(
      request,
      new AbortController().signal,
    ));
  };

  test("each call gets what is left of the cap, then none", async () => {
    const { adapters, calls } = recording(5);
    const adapter = cappedSearches(adapters, model, true, 8);
    for (let step = 0; step < 4; step += 1) await drain(adapter);
    // [0] is the plain adapter built up front; then 5 left of 8 -> 5, 3, 0, 0.
    expect(calls.slice(1)).toEqual([
      { webSearch: true, maxSearches: 5 },
      { webSearch: true, maxSearches: 3 },
      { webSearch: false },
      { webSearch: false },
    ]);
  });

  test("a run without provider search is the plain adapter", () => {
    const { adapters, calls } = recording(0);
    cappedSearches(adapters, model, false);
    expect(calls).toEqual([{ webSearch: false }]);
  });
});

describe("serverAdapters: ollamaFetch", () => {
  const refuse = () =>
    Response.json(
      { type: "error", error: { type: "invalid_request_error", message: "x" } },
      { status: 400 },
    );
  async function run(provider: "anthropic" | "ollama") {
    const seen: string[] = [];
    const ollamaFetch = (async () => {
      seen.push("ollama");
      return refuse();
    }) as unknown as typeof fetch;
    const shared = (async () => {
      seen.push("shared");
      return refuse();
    }) as unknown as typeof fetch;
    const adapter = serverAdapters({
      anthropicKey: "key",
      ollamaBaseUrl: "http://ollama.test:11434",
      fetch: shared,
      ollamaFetch,
    }).adapterFor({
      provider,
      providerModel:
        provider === "anthropic" ? "claude-sonnet-5-5" : "qwen3:14b",
      contextWindow: 32_768,
    });
    try {
      for await (const _ of adapter.stream(
        { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] },
        new AbortController().signal,
      )) {
        // The provider's refusal ends the stream.
      }
    } catch {
      // Only the fetch used matters here.
    }
    return new Set(seen);
  }

  test("an Ollama call goes through ollamaFetch, never the shared one", async () => {
    expect([...(await run("ollama"))]).toEqual(["ollama"]);
  });

  test("a Claude call never goes through ollamaFetch", async () => {
    expect([...(await run("anthropic"))]).toEqual(["shared"]);
  });
});

describe("withReplyLength: the persona's reply length on a run", () => {
  // The requests the wrapped adapter received.
  function seen() {
    const requests: Parameters<ModelAdapter["stream"]>[0][] = [];
    const adapter: ModelAdapter = {
      provider: "ollama",
      model: "qwen3:14b",
      async *stream(req): AsyncGenerator<ModelEvent> {
        requests.push(req);
        yield { type: "finish", reason: "end" };
      },
    };
    return { requests, adapter };
  }
  const run = async (adapter: ModelAdapter, req: object) => {
    for await (const _ of adapter.stream(
      { messages: [], system: [{ text: "You are Lea." }], ...req } as never,
      new AbortController().signal,
    ));
  };

  test("every length but long adds one system line and a ceiling", async () => {
    for (const [length, ceiling, line] of [
      ["short", 400, "1 to 3 short sentences"],
      ["concise", 700, "one short paragraph"],
      ["normal", 1200, "few short paragraphs"],
      ["detailed", 2500, "developed paragraphs"],
    ] as const) {
      const { requests, adapter } = seen();
      await run(withReplyLength(adapter, length), {});
      expect(requests[0]?.maxTokens).toBe(ceiling);
      expect(requests[0]?.system).toHaveLength(2);
      expect(requests[0]?.system?.[1]?.text).toContain(line);
    }
  });

  test("long is the plain adapter", async () => {
    const { requests, adapter } = seen();
    expect(withReplyLength(adapter, "long")).toBe(adapter);
    await run(adapter, {});
    expect(requests[0]?.maxTokens).toBeUndefined();
  });

  test("a call that thinks keeps the instruction but gets no ceiling", async () => {
    const { requests, adapter } = seen();
    await run(withReplyLength(adapter, "short"), {
      thinking: { budgetTokens: 2000 },
    });
    expect(requests[0]?.maxTokens).toBeUndefined();
    expect(requests[0]?.system).toHaveLength(2);
  });

  test("a ceiling the call set is kept", async () => {
    const { requests, adapter } = seen();
    await run(withReplyLength(adapter, "short"), { maxTokens: 50 });
    expect(requests[0]?.maxTokens).toBe(50);
  });
});

describe("withRoleplay: the reminder and the sampling of a roleplay run", () => {
  function seen(provider: "ollama" | "anthropic") {
    const requests: Parameters<ModelAdapter["stream"]>[0][] = [];
    const adapter: ModelAdapter = {
      provider,
      model: "m",
      async *stream(req): AsyncGenerator<ModelEvent> {
        requests.push(req);
        yield { type: "finish", reason: "end" };
      },
    };
    return { requests, adapter };
  }
  const run = async (adapter: ModelAdapter, messages: unknown[]) => {
    for await (const _ of adapter.stream(
      { messages } as never,
      new AbortController().signal,
    ));
  };
  const said = { role: "user", parts: [{ type: "text", text: "Salut" }] };

  test("the member's last message carries the reminder; a local model gets the penalties", async () => {
    const { requests, adapter } = seen("ollama");
    await run(withRoleplay(adapter, "[note]"), [said]);
    expect(requests[0]?.messages.at(-1)?.parts).toEqual([
      { type: "text", text: "Salut" },
      { type: "text", text: "[note]" },
    ]);
    expect(requests[0]?.providerOptions?.["options"]).toMatchObject({
      repeat_penalty: 1.08,
      presence_penalty: 0.4,
    });
    expect(said.parts).toHaveLength(1);
  });

  test("Claude gets the reminder but no sampling options", async () => {
    const { requests, adapter } = seen("anthropic");
    await run(withRoleplay(adapter, "[note]"), [said]);
    expect(requests[0]?.messages.at(-1)?.parts).toHaveLength(2);
    expect(requests[0]?.providerOptions).toBeUndefined();
  });

  test("a call that does not end on the member's text is left as it is", async () => {
    const { requests, adapter } = seen("ollama");
    const answer = {
      role: "assistant",
      parts: [{ type: "text", text: "Oui" }],
    };
    await run(withRoleplay(adapter, "[note]"), [said, answer]);
    expect(requests[0]?.messages.at(-1)).toEqual(answer as never);
  });
});
