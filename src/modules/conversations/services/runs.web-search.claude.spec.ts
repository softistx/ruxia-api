import { beforeAll, describe, expect, test } from "bun:test";
import { costOf } from "@softistx/ai-anthropic";
import { fakeModel } from "@softistx/ai-testing";
import {
  adaptersByModel,
  inSequence,
  searchedModel,
  stallingAfter,
} from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { graphql } from "~/generated/graphql";
import {
  ask,
  conversationOf,
  proposals,
  titlesModel,
  usage,
} from "~/web-search";
import { appMongo } from "../../../config/db";

const kit = authApp();
const haiku = "claude-haiku-5-5";

const WEB_CITATIONS = graphql(`
  query WebCitationsClaude($id: ID!) {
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
});

describe("web search on a Claude model (the provider's tool)", () => {
  test("a Claude model without the webSearch capability is offered no server tool and starts trusted", async () => {
    const plainId = "spec-web:plain";
    await appMongo.db.models.createMany([
      {
        _id: plainId,
        provider: "anthropic" as const,
        providerModel: "claude-sonnet-5-5",
        label: "Plain",
        capabilities: ["tools" as const],
        contextWindow: 200_000,
        enabled: true,
      },
    ]);
    try {
      const asked: unknown[] = [];
      const ada = await memberOf(kit, {
        adapters: {
          adapterFor: (model, options) => {
            asked.push(options?.webSearch);
            return adaptersByModel({
              [sonnet]: fakeModel([
                {
                  toolCalls: [
                    { name: "remember", input: { text: "Likes tea" } },
                  ],
                },
                { text: "Done", usage },
              ]),
              [haiku]: titlesModel(),
            }).adapterFor(model, options);
          },
        },
      });
      const { id, personaId } = await conversationOf(ada, {
        modelId: plainId,
        webSearch: true,
      });
      expect(proposals(await ask(kit, ada, id))).toEqual([]);
      expect(asked[0]).toBe(false);
      expect(await ada.memory.list(personaId)).toHaveLength(1);
    } finally {
      await appMongo.db.models.raw.deleteMany({ _id: plainId });
    }
  });

  const citations = [
    {
      url: "https://example.com/bun",
      title: "Bun",
      citedText: "Bun is a fast runtime.",
    },
    { url: "ftp://example.com/x", title: "Odd", citedText: "no" },
  ];

  test("the provider's search is kept in the stored parts, priced, and its sources shown", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: searchedModel({
          text: "Bun is fast.",
          searches: 2,
          citations,
          usage,
        }),
        [haiku]: titlesModel(),
      }),
    });
    const { id } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: true,
    });
    const answer = await ask(kit, ada, id);
    expect(answer.status).toBe("done");
    expect(answer.parts.map((part) => part.type)).toEqual([
      "server-tool",
      "server-tool",
      "text",
    ]);
    const text = answer.parts[2];
    expect(text).toMatchObject({
      type: "text",
      citations: [
        { type: "web", url: "https://example.com/bun", raw: { opaque: true } },
        { type: "web", url: "ftp://example.com/x" },
      ],
    });
    expect(answer.usage?.webSearches).toBe(2);
    expect(answer.cost).toBe(
      costOf({ ...usage, webSearches: 2 }, "claude-sonnet-5-5") ?? null,
    );
    expect(answer.cost).toBeGreaterThan(
      costOf(usage, "claude-sonnet-5-5") ?? 0,
    );
    const read = await kit
      .client(ada.token)
      .query(WEB_CITATIONS, { variables: { id } });
    const parts =
      read.data?.conversation.messages.edges.flatMap(
        (edge) => edge.node.parts,
      ) ?? [];
    // Only the http(s) source, with its title and cited passage: neither the
    // provider's blocks nor its opaque citation object reach a client.
    expect(
      parts.filter((part) => part.__typename === "MessageWebCitationPart"),
    ).toEqual([
      {
        __typename: "MessageWebCitationPart",
        url: "https://example.com/bun",
        title: "Bun",
        snippet: "Bun is a fast runtime.",
      },
    ]);
    expect(JSON.stringify(read.data)).not.toContain("opaque");
  });

  test("the run is untrusted from the start: remember is proposed even before any search", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: fakeModel([
          { toolCalls: [{ name: "remember", input: { text: "Likes tea" } }] },
          { text: "Done", usage },
        ]),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: true,
    });
    const answer = await ask(kit, ada, id);
    expect(proposals(answer)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });

  test("control: without web search on the persona, the same remember is written", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: fakeModel([
          { toolCalls: [{ name: "remember", input: { text: "Likes tea" } }] },
          { text: "Done", usage },
        ]),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: false,
    });
    expect(proposals(await ask(kit, ada, id))).toEqual([]);
    expect(await ada.memory.list(personaId)).toHaveLength(1);
  });

  test("a later turn whose history holds the provider's blocks is tainted, with the search off", async () => {
    const remembering = fakeModel([
      { toolCalls: [{ name: "remember", input: { text: "Likes tea" } }] },
      { text: "Done", usage },
    ]);
    let calls = 0;
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: {
          provider: "test",
          model: "two-turns",
          stream: (request, signal) =>
            calls++ === 0
              ? searchedModel({
                  text: "Bun.",
                  searches: 1,
                  citations: [],
                  usage,
                }).stream(request, signal)
              : remembering.stream(request, signal),
        },
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: true,
    });
    await ask(kit, ada, id, "Search");
    await ada.personas.update(personaId, { tools: { webSearch: false } });
    const second = await ask(kit, ada, id, "Remember it");
    expect(proposals(second)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });

  test("a search that is stopped still taints: with the search turned off, the next remember is proposed", async () => {
    const stalled = stallingAfter("partial");
    const remembering = fakeModel([
      { toolCalls: [{ name: "remember", input: { text: "Likes tea" } }] },
      { text: "Done", usage },
    ]);
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: inSequence(stalled.model, remembering),
        [haiku]: titlesModel(),
      }),
    });
    const { id, personaId } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: true,
    });
    const sent = await ada.runs.send({ conversationId: id, text: "Search" });
    await stalled.ready;
    await ada.runs.stop(sent.runId);
    await ada.runtime.settled(sent.runId);
    const stopped = await ada.runMessages.ofRun(sent.runId);
    expect(stopped).toMatchObject({ status: "stopped", untrusted: true });
    // Only the text survived: the parts alone would call this run trusted.
    expect(stopped?.parts.map((part) => part.type)).toEqual(["text"]);
    await ada.personas.update(personaId, { tools: { webSearch: false } });
    const next = await ask(kit, ada, id, "Remember it");
    expect(proposals(next)).toHaveLength(1);
    expect(await ada.memory.list(personaId)).toEqual([]);
  });

  test("a run with no search that is stopped stays trusted", async () => {
    const stalled = stallingAfter("partial", false);
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({
        [sonnet]: stalled.model,
        [haiku]: titlesModel(),
      }),
    });
    const { id } = await conversationOf(ada, {
      modelId: sonnet,
      webSearch: false,
    });
    const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
    await stalled.ready;
    await ada.runs.stop(sent.runId);
    await ada.runtime.settled(sent.runId);
    expect((await ada.runMessages.ofRun(sent.runId))?.untrusted).toBe(false);
  });
});
