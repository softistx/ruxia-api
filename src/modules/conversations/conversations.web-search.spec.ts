import { describe, expect, test } from "bun:test";
import { searxngWebSearch } from "./conversations.web-search";

const ollamaTools = {
  provider: "ollama" as const,
  capabilities: ["tools" as const],
};
const claude = {
  provider: "anthropic" as const,
  capabilities: ["webSearch" as const],
};
const on = { tools: { webSearch: true } };
const off = { tools: { webSearch: false } };
const fetched: string[] = [];
const search = searxngWebSearch({
  baseUrl: "http://searxng.test:8080",
  fetch: async (input) => {
    fetched.push(input);
    return Response.json({ results: [] });
  },
});

describe("searxngWebSearch", () => {
  test("an Ollama model that can call tools, of a persona with web search, gets the web_search tool", () => {
    const tools = search.toolsFor(ollamaTools, on, "fr");
    expect(tools.map((tool) => tool.name)).toEqual(["web_search"]);
  });

  test("no tool for a persona without it, for a Claude model, or without an instance", () => {
    expect(search.toolsFor(ollamaTools, off, "fr")).toEqual([]);
    expect(search.toolsFor(claude, on, "fr")).toEqual([]);
    expect(
      searxngWebSearch({ baseUrl: undefined }).toolsFor(ollamaTools, on, "fr"),
    ).toEqual([]);
  });

  test("an Ollama model that cannot call tools gets no tool", () => {
    const blind = { provider: "ollama" as const, capabilities: [] };
    expect(search.toolsFor(blind, on, "fr")).toEqual([]);
  });

  test("nothing is fetched until the model uses the tool", () => {
    search.toolsFor(ollamaTools, on, "en");
    expect(fetched).toEqual([]);
  });
});
