import { beforeAll, describe, expect, test } from "bun:test";
import { defineTool } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import { z } from "zod";
import { adaptersByModel, searchedModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { framesOf, streamRun } from "~/runs";
import { memoryStatuses, ollamaUp } from "~/statuses";
import { conversationOf, titlesModel, usage } from "~/web-search";
import { appMongo } from "../../config/db";

const ollamaId = "spec-events-web:ollama";
const haiku = "claude-haiku-5-5";

beforeAll(async () => {
  await appMongo.db.models.raw.deleteMany({ _id: ollamaId });
  await appMongo.db.models.createMany([
    {
      _id: ollamaId,
      provider: "ollama" as const,
      providerModel: "events-web:1",
      label: "Web",
      capabilities: ["tools" as const],
      contextWindow: 32_768,
      enabled: true,
    },
  ]);
});

const never = ["opaque", "server_tool_use", "javascript:", "file:", "secret"];

async function streamOf(
  kit: ReturnType<typeof authApp>,
  ada: Awaited<ReturnType<typeof memberOf>>,
  id: string,
) {
  const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
  const response = await streamRun(kit, sent.runId, { token: ada.token });
  expect(response.status).toBe(200);
  return response.text();
}

describe("GET /runs/:runId/events carries no raw provider data", () => {
  test("a Claude search: no server-tool event, no raw, no unsafe address", async () => {
    const adapters = adaptersByModel({
      [sonnet]: searchedModel({
        text: "Bun is fast.",
        searches: 1,
        citations: [
          {
            url: "https://example.com/bun",
            title: "Bun",
            citedText: "Fast.",
          },
          { url: "javascript:alert(1)", title: "Bad" },
        ],
        usage,
      }),
      [haiku]: titlesModel(),
    });
    const kit = authApp(undefined, { adapters });
    const ada = await memberOf(kit, { adapters });
    const { id } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: true,
    });
    const body = await streamOf(kit, ada, id);
    const { frames } = framesOf(body);
    expect(frames.map((frame) => frame.event)).not.toContain("server-tool");
    expect(frames.map((frame) => frame.event)).toContain("citation");
    expect(body).toContain("https://example.com/bun");
    for (const word of never) expect(body).not.toContain(word);
  });

  test("an Ollama search: the result keeps its http(s) sources only", async () => {
    const search = defineTool({
      name: "web_search",
      description: "Searches.",
      input: z.object({ query: z.string() }),
      execute: async ({ query }) => ({
        source: "web-search",
        query,
        secret: "x",
        results: [
          { type: "web", url: "file:///etc/passwd", title: "No" },
          { type: "web", url: "https://a.test/", title: "A", snippet: "S" },
        ],
      }),
    });
    const adapters = adaptersByModel({
      "events-web:1": fakeModel([
        { toolCalls: [{ name: "web_search", input: { query: "bun" } }] },
        { text: "Done" },
      ]),
      [haiku]: titlesModel(),
    });
    const webSearch = { toolsFor: () => [search] };
    const kit = authApp(undefined, {
      adapters,
      webSearch,
      statuses: memoryStatuses(ollamaUp(["events-web:1"])),
    });
    const ada = await memberOf(kit, {
      adapters,
      webSearch,
      statuses: memoryStatuses(ollamaUp(["events-web:1"])),
    });
    const { id } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    const body = await streamOf(kit, ada, id);
    expect(body).toContain("https://a.test/");
    for (const word of never) expect(body).not.toContain(word);
  });
});
