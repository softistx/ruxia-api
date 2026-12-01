import { describe, expect, test } from "bun:test";
import { serverAdapters } from "./conversations.adapters";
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
