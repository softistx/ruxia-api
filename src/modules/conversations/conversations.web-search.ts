import type { AnyTool } from "@softistx/ai-core";
import { searxngSearchTool } from "@softistx/ai-core/web-search";
import type { ModelDocument } from "../models";
import type { PersonaDocument } from "../personas/models";

// The web search tools of a run, a port the registry passes (never defaulted
// but at `createApp`): the tools an Ollama model is offered. A Claude model
// searches at the provider instead (`ModelAdapters`, `webSearch`), so it is
// given none here.
export interface WebSearchTools {
  toolsFor(
    model: Pick<ModelDocument, "provider" | "capabilities">,
    persona: { tools: Pick<PersonaDocument["tools"], "webSearch"> },
    locale: string,
  ): AnyTool[];
}

// The SearXNG instance's: `web_search` (its results are titles, URLs and
// snippets, never a page) when the persona enables the search, the model is an
// Ollama one and the instance is set. No instance means no search, not an error
// (`SEARXNG_URL` is optional). `fetch` is the specs' seam, none in production.
export function searxngWebSearch(options: {
  baseUrl: string | undefined;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}): WebSearchTools {
  const { baseUrl } = options;
  return {
    toolsFor: (model, persona, locale) =>
      baseUrl === undefined ||
      model.provider !== "ollama" ||
      !model.capabilities.includes("tools") ||
      !persona.tools.webSearch
        ? []
        : [
            searxngSearchTool({
              baseUrl,
              language: locale,
              ...(options.fetch && { fetch: options.fetch }),
            }) as AnyTool,
          ],
  };
}
