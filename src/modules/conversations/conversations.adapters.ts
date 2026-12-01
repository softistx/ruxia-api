import { anthropic, webSearch } from "@softistx/ai-anthropic";
import type { ModelAdapter } from "@softistx/ai-core";
import { ollama } from "@softistx/ai-ollama";
import type { ModelDocument } from "../models";
import { WEB_SEARCH_MAX_USES } from "./conversations.utils";

// The provider adapter of a catalogue model, built per call (they hold no
// connection): the registry passes it, never defaulted but at `createApp`.
//
// `webSearch` gives a Claude model the provider's own search tool (run at the
// provider, at most `WEB_SEARCH_MAX_USES` searches a call). An Ollama model has
// none: its search is a tool of the run (`WebSearchTools`). A call that does not
// ask (the titles, the summaries) never searches.
export interface AdapterOptions {
  webSearch?: boolean;
}

export interface ModelAdapters {
  adapterFor(
    model: Pick<ModelDocument, "provider" | "providerModel" | "contextWindow">,
    options?: AdapterOptions,
  ): ModelAdapter;
}

// The server's: Claude models through the key, Ollama ones through the
// server's base URL, with the model's own window as the context size. Without
// a key a Claude call fails with the provider's authentication error.
export function serverAdapters(options: {
  anthropicKey: string | undefined;
  ollamaBaseUrl: string | undefined;
  // For specs: replaces the global `fetch` of both providers.
  fetch?: typeof fetch;
}): ModelAdapters {
  return {
    adapterFor: (model, call = {}) =>
      model.provider === "anthropic"
        ? anthropic({
            apiKey: options.anthropicKey ?? "",
            model: model.providerModel,
            ...(options.fetch && { fetch: options.fetch }),
            ...(call.webSearch === true && {
              serverTools: [webSearch({ maxUses: WEB_SEARCH_MAX_USES })],
            }),
          })
        : ollama({
            model: model.providerModel,
            numCtx: model.contextWindow,
            ...(options.fetch && { fetch: options.fetch }),
            ...(options.ollamaBaseUrl !== undefined && {
              baseUrl: options.ollamaBaseUrl,
            }),
          }),
  };
}
