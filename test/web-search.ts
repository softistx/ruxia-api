import { fakeModel } from "@softistx/ai-testing";
import {
  searxngWebSearch,
  type WebSearchTools,
} from "../src/modules/conversations";
import type { AuthApp } from "./auth";
import type { memberOf } from "./conversations";
import { makePersona } from "./personas";

// A web search that offers no tool: what a spec gets unless it scripts one.
export const noWebSearch: WebSearchTools = { toolsFor: () => [] };

export const usage = {
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export function searxng() {
  const asked: string[] = [];
  const search = searxngWebSearch({
    baseUrl: "http://searxng.test:8080",
    fetch: async (input) => {
      asked.push(input);
      return Response.json({
        results: [
          {
            url: "https://example.com/bun",
            title: "Bun",
            content: "Bun is a fast runtime.",
          },
          { url: "javascript:alert(1)", title: "Bad", content: "x" },
          { url: "https://example.org/deno", content: "Deno too." },
        ],
      });
    },
  });
  return { search, asked };
}

export type Member = Awaited<ReturnType<typeof memberOf>>;

// A persona with memory (the member remembers without asking) and web search
// `on` or off, and a conversation with it on `modelId`.
export async function conversationOf(
  ada: Member,
  options: { modelId: string; webSearch: boolean },
) {
  await ada.members.updateSettings({ rememberWithoutAsking: true });
  const persona = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: options.modelId,
    tools: { memory: true, webSearch: options.webSearch },
  });
  const conversation = await ada.conversations.start({
    personaId: String(persona._id),
  });
  return { personaId: String(persona._id), id: String(conversation._id) };
}

export async function ask(
  kit: Pick<AuthApp, "auth">,
  ada: Member,
  conversationId: string,
  text = "Hi",
) {
  const sent = await ada.runs.send({ conversationId, text });
  await ada.runtime.settled(sent.runId);
  await kit.auth.background.settled();
  const answer = await ada.runMessages.ofRun(sent.runId);
  if (answer === undefined) throw new Error("no answer was written");
  return answer;
}

// The model that titles the conversations (twice at most).
export const titlesModel = () =>
  fakeModel([{ object: { title: "T" } }, { object: { title: "T" } }]);
export const toolNames = (model: {
  requests: { tools?: readonly { name: string }[] }[];
}) => model.requests[0]?.tools?.map((tool) => tool.name) ?? [];
export const proposals = (answer: { parts: { type: string }[] }) =>
  answer.parts.filter((part) => part.type === "proposed-action");
