import { describe, expect, test } from "bun:test";
import { searxngWebSearch } from "./conversations.web-search";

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
  test("an Ollama model of a persona with web search gets the web_search tool", () => {
    const tools = search.toolsFor({ provider: "ollama" }, on, "fr");
    expect(tools.map((tool) => tool.name)).toEqual(["web_search"]);
  });

  test("no tool for a persona without it, for a Claude model, or without an instance", () => {
    expect(search.toolsFor({ provider: "ollama" }, off, "fr")).toEqual([]);
    expect(search.toolsFor({ provider: "anthropic" }, on, "fr")).toEqual([]);
    expect(
      searxngWebSearch({ baseUrl: undefined }).toolsFor(
        { provider: "ollama" },
        on,
        "fr",
      ),
    ).toEqual([]);
  });

  test("nothing is fetched until the model uses the tool", () => {
    search.toolsFor({ provider: "ollama" }, on, "en");
    expect(fetched).toEqual([]);
  });
});
