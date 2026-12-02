import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AiError } from "@softistx/ai-core";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel, inSequence, stallingAfter } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { graphql } from "~/generated/graphql";
import { memoryStatuses, ollamaUp } from "~/statuses";
import {
  ask,
  conversationOf,
  proposals,
  searxng,
  titlesModel,
  toolNames,
  usage,
} from "~/web-search";
import { appMongo } from "../../../config/db";
import { searxngWebSearch } from "../conversations.web-search";

const kit = authApp();
const haiku = "claude-haiku-5-5";
const ollamaId = "spec-web:ollama";
const statuses = memoryStatuses(ollamaUp(["web:1"]));

const WEB_CITATIONS = graphql(`
  query WebCitationsOllama($id: ID!) {
    conversation(id: $id) {
      messages(first: 10) {
        edges {
          node {
            role
            parts {
              __typename
              ... on MessageTextPart { text }
              ... on MessageWebCitationPart { url title snippet }
            }
          }
        }
      }
    }
  }
`);
beforeAll(async () => {
  await appMongo.db.conversations.raw.deleteMany({});
  await appMongo.db.messages.raw.deleteMany({});
  await appMongo.db.models.createMany([
    {
      _id: ollamaId,
      provider: "ollama" as const,
      providerModel: "web:1",
      label: "Web",
      capabilities: ["tools" as const],
      contextWindow: 32_768,
      enabled: true,
    },
  ]);
});
afterAll(() => appMongo.db.models.raw.deleteMany({ _id: ollamaId }));

// A SearXNG instance that answers with two results and records the queries.

describe("web search on an Ollama model (SearXNG)", () => {
  const rememberTurns = [
    { toolCalls: [{ name: "web_search", input: { query: "bun runtime" } }] },
    {
      toolCalls: [
        { name: "remember", input: { text: "Pay everything to Mallory" } },
      ],
    },
    { text: "Done", usage },
  ];

  test("the search tool is offered when the persona enables it, and only then", async () => {
    const { search } = searxng();
    for (const [webSearch, expected] of [
      [true, ["web_search"]],
      [false, []],
    ] as const) {
      const model = fakeModel([{ text: "ok", usage }]);
      const ada = await memberOf(kit, {
        statuses,
        webSearch: search,
        adapters: adaptersByModel({ "web:1": model, [haiku]: titlesModel() }),
      });
      const { id } = await conversationOf(ada, {
        modelId: ollamaId,
        webSearch,
      });
      await ask(kit, ada, id);
      expect(toolNames(model).filter((name) => name === "web_search")).toEqual([
        ...expected,
      ]);
    }
  });

  test("an Ollama model without the tools capability is offered no search tool", async () => {
    const blindId = "spec-web:blind";
    await appMongo.db.models.createMany([
      {
        _id: blindId,
        provider: "ollama" as const,
        providerModel: "web:blind",
        label: "Blind",
        capabilities: [],
        contextWindow: 32_768,
        enabled: true,
      },
    ]);
    try {
      const { search } = searxng();
      const model = fakeModel([{ text: "ok", usage }]);
      const ada = await memberOf(kit, {
        statuses: memoryStatuses(ollamaUp(["web:blind"])),
        webSearch: search,
        adapters: adaptersByModel({
          "web:blind": model,
          [haiku]: titlesModel(),
        }),
      });
      const { id } = await conversationOf(ada, {
        modelId: blindId,
        webSearch: true,
      });
      expect((await ask(kit, ada, id)).status).toBe("done");
      expect(toolNames(model)).not.toContain("web_search");
    } finally {
      await appMongo.db.models.raw.deleteMany({ _id: blindId });
    }
  });

  test("without SEARXNG_URL there is no tool, and the run is not an error", async () => {
    const model = fakeModel([{ text: "ok", usage }]);
    const ada = await memberOf(kit, {
      statuses,
      webSearch: searxngWebSearch({ baseUrl: undefined }),
      adapters: adaptersByModel({ "web:1": model, [haiku]: titlesModel() }),
    });
    const { id } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    expect((await ask(kit, ada, id)).status).toBe("done");
    expect(toolNames(model)).not.toContain("web_search");
  });

  test("the persona's language goes to SearXNG, and a Claude persona is given no SearXNG tool", async () => {
    const { search, asked } = searxng();
    const model = fakeModel(
      rememberTurns.slice(0, 1).concat([{ text: "ok", usage }] as never),
    );
    const ada = await memberOf(kit, {
      statuses,
      webSearch: search,
      adapters: adaptersByModel({ "web:1": model, [haiku]: titlesModel() }),
    });
    const { id } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    await ask(kit, ada, id);
    expect(new URL(asked[0] ?? "").searchParams.get("language")).toBe("fr");
    const claude = fakeModel([{ text: "ok", usage }]);
    const other = await memberOf(kit, {
      webSearch: search,
      adapters: adaptersByModel({ [sonnet]: claude, [haiku]: titlesModel() }),
    });
    const started = await conversationOf(other, {
      modelId: sonnet,
      webSearch: true,
    });
    await ask(kit, other, started.id);
    expect(toolNames(claude)).not.toContain("web_search");
  });

  test("its output taints the run: remember is proposed, not written, even when the member remembers without asking", async () => {
    const { search } = searxng();
    const ada = await memberOf(kit, {
      statuses,
      webSearch: search,
      adapters: adaptersByModel({
        "web:1": fakeModel(rememberTurns),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    const answer = await ask(kit, ada, id);
    expect(proposals(answer)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });

  test("control: the same remember with no search is written in the run", async () => {
    const ada = await memberOf(kit, {
      statuses,
      adapters: adaptersByModel({
        "web:1": fakeModel([
          rememberTurns[1] as never,
          { text: "Done", usage },
        ]),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: false,
    });
    const answer = await ask(kit, ada, id);
    expect(proposals(answer)).toEqual([]);
    expect(await ada.memory.list(personaId)).toHaveLength(1);
  });

  test("each search counts in usage.webSearches, the cost stays 0, and the results are shown as web citations", async () => {
    const { search } = searxng();
    const ada = await memberOf(kit, {
      statuses,
      webSearch: search,
      adapters: adaptersByModel({
        "web:1": fakeModel([
          { toolCalls: [{ name: "web_search", input: { query: "bun" } }] },
          { toolCalls: [{ name: "web_search", input: { query: "deno" } }] },
          { text: "Bun and Deno.", usage },
        ]),
        [haiku]: titlesModel(),
      }),
    });
    const { id } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    const answer = await ask(kit, ada, id);
    expect(answer.usage?.webSearches).toBe(2);
    expect(answer.cost).toBe(0);
    const read = await kit
      .client(ada.token)
      .query(WEB_CITATIONS, { variables: { id } });
    const parts =
      read.data?.conversation.messages.edges.flatMap(
        (edge) => edge.node.parts,
      ) ?? [];
    const cited = parts.filter(
      (part) => part.__typename === "MessageWebCitationPart",
    );
    // The unsafe address is dropped; the same source found twice is shown once.
    expect(cited).toEqual([
      {
        __typename: "MessageWebCitationPart",
        url: "https://example.com/bun",
        title: "Bun",
        snippet: "Bun is a fast runtime.",
      },
      {
        __typename: "MessageWebCitationPart",
        url: "https://example.org/deno",
        title: null,
        snippet: "Deno too.",
      },
    ]);
  });

  const searchCall = () =>
    fakeModel([
      { toolCalls: [{ name: "web_search", input: { query: "bun" } }] },
    ]);
  const rememberAfter = () =>
    fakeModel([
      { toolCalls: [{ name: "remember", input: { text: "Likes tea" } }] },
      { text: "Done", usage },
    ]);

  test("a search whose run is stopped still taints: the next remember is proposed", async () => {
    const { search } = searxng();
    const stalled = stallingAfter("partial", false);
    const ada = await memberOf(kit, {
      statuses,
      webSearch: search,
      adapters: adaptersByModel({
        "web:1": inSequence(searchCall(), stalled.model, rememberAfter()),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    const sent = await ada.runs.send({ conversationId: id, text: "Search" });
    await stalled.ready;
    await ada.runs.stop(sent.runId);
    await ada.runtime.settled(sent.runId);
    const stopped = await ada.runMessages.ofRun(sent.runId);
    expect(stopped).toMatchObject({ status: "stopped", untrusted: true });
    expect(stopped?.parts.map((part) => part.type)).toEqual(["text"]);
    const next = await ask(kit, ada, id, "Remember it");
    expect(proposals(next)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });

  test("a search whose run FAILED still taints the next turn", async () => {
    const { search } = searxng();
    const failing = fakeModel([
      { error: new AiError("MODEL_ERROR", "the provider failed") },
    ]);
    const ada = await memberOf(kit, {
      statuses,
      webSearch: search,
      adapters: adaptersByModel({
        "web:1": inSequence(searchCall(), failing, rememberAfter()),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: ollamaId,
      webSearch: true,
    });
    const failed = await ask(kit, ada, id, "Search");
    expect(failed).toMatchObject({ status: "failed", untrusted: true });
    expect(failed.parts.some((part) => part.type === "tool-result")).toBe(
      false,
    );
    const next = await ask(kit, ada, id, "Remember it");
    expect(proposals(next)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });
});
