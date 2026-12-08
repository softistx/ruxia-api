import { anthropic, webSearch } from "@softistx/ai-anthropic";
import type { ModelAdapter, ModelEvent } from "@softistx/ai-core";
import { ollama } from "@softistx/ai-ollama";
import { type ModelDocument, ollamaOptionsOf, samplersOf } from "../models";
import { REPLY_LENGTH_PLANS, type ReplyLength } from "../personas";
import {
  type RoleplayNames,
  roleplayLinesOf,
  streamRoleplayLines,
} from "./conversations.member-lines";
import { RUN_WEB_SEARCH_MAX, WEB_SEARCH_MAX_USES } from "./conversations.utils";

// The provider adapter of a catalogue model, built per call (they hold no
// connection): the registry passes it, never defaulted but at `createApp`.
//
// `webSearch` gives a Claude model the provider's own search tool (run at the
// provider, at most `WEB_SEARCH_MAX_USES` searches a call). An Ollama model has
// none: its search is a tool of the run (`WebSearchTools`). A call that does not
// ask (the titles, the summaries) never searches.
export interface AdapterOptions {
  webSearch?: boolean;
  // The searches this call may run at most (default `WEB_SEARCH_MAX_USES`).
  maxSearches?: number;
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
  // The Ollama adapter's own fetch (the Cloudflare Access headers): never
  // given to the Anthropic one. Wins over `fetch` for Ollama.
  ollamaFetch?: typeof fetch;
}): ModelAdapters {
  return {
    adapterFor: (model, call = {}) =>
      model.provider === "anthropic"
        ? anthropic({
            apiKey: options.anthropicKey ?? "",
            model: model.providerModel,
            ...(options.fetch && { fetch: options.fetch }),
            ...(call.webSearch === true && {
              serverTools: [
                webSearch({
                  maxUses: call.maxSearches ?? WEB_SEARCH_MAX_USES,
                }),
              ],
            }),
          })
        : ollama({
            model: model.providerModel,
            numCtx: model.contextWindow,
            ...((options.ollamaFetch ?? options.fetch) && {
              fetch: options.ollamaFetch ?? options.fetch,
            }),
            ...(options.ollamaBaseUrl !== undefined && {
              baseUrl: options.ollamaBaseUrl,
            }),
          }),
  };
}

// A run's adapter with the provider's web search capped over the whole run:
// each model call is built with what is left of `RUN_WEB_SEARCH_MAX` (at most
// `WEB_SEARCH_MAX_USES`), the searches its usage reports are taken off, and
// once none is left the calls carry no search tool. Without the tool the
// adapter is the plain one.
export function cappedSearches(
  adapters: ModelAdapters,
  model: Parameters<ModelAdapters["adapterFor"]>[0],
  webSearch: boolean,
  cap = RUN_WEB_SEARCH_MAX,
): ModelAdapter {
  const plain = adapters.adapterFor(model, { webSearch });
  if (!webSearch) return plain;
  let used = 0;
  return {
    provider: plain.provider,
    model: plain.model,
    ...(plain.countTokens && {
      countTokens: plain.countTokens.bind(plain),
    }),
    async *stream(req, signal): AsyncGenerator<ModelEvent> {
      const left = cap - used;
      const call = adapters.adapterFor(
        model,
        left > 0
          ? {
              webSearch: true,
              maxSearches: Math.min(left, WEB_SEARCH_MAX_USES),
            }
          : { webSearch: false },
      );
      for await (const event of call.stream(req, signal)) {
        if (event.type === "usage") used += event.usage.webSearches ?? 0;
        yield event;
      }
    },
  };
}

// The adapter of a run that keeps the persona's reply length: one more system
// line, and a token ceiling as a safety net. The ceiling is left off a call
// that thinks (the thinking tokens count toward it and would starve the
// answer; the instruction alone holds) and never replaces one the call sets.
export function withReplyLength(
  adapter: ModelAdapter,
  length: ReplyLength,
): ModelAdapter {
  const { instruction, maxTokens } = REPLY_LENGTH_PLANS[length];
  if (instruction === null && maxTokens === null) return adapter;
  return {
    provider: adapter.provider,
    model: adapter.model,
    ...(adapter.countTokens && {
      countTokens: adapter.countTokens.bind(adapter),
    }),
    stream: (req, signal) =>
      adapter.stream(
        {
          ...req,
          ...(instruction !== null && {
            system: [...(req.system ?? []), { text: instruction }],
          }),
          ...(maxTokens !== null &&
            req.maxTokens === undefined &&
            req.thinking === undefined && { maxTokens }),
        },
        signal,
      ),
  };
}

// The adapter of a roleplay run: `reminder` (already expanded) is added as a
// last text part of the member's last message, in the request only. (No
// sampling penalty: it punished the convention's own markers, which every
// reply repeats, and the model dropped them.) A request that does not end on
// the member's text (a tool loop's later calls) keeps its messages as they are.
// The reply's lines are set right as it streams, and so are the past replies
// the request carries, so the model stops copying its slips: a line written as
// the member is dropped, the character's own name marker removed, and a bare
// narration line put between asterisks (conversations.member-lines.ts).
export function withRoleplay(
  adapter: ModelAdapter,
  reminder: string,
  names: RoleplayNames,
): ModelAdapter {
  return {
    provider: adapter.provider,
    model: adapter.model,
    ...(adapter.countTokens && {
      countTokens: adapter.countTokens.bind(adapter),
    }),
    stream: (req, signal) => {
      const last = req.messages.at(-1);
      const endsOnText =
        last?.role === "user" &&
        last.parts.some((part) => part.type === "text");
      const past = req.messages.map((message) =>
        message.role === "assistant"
          ? {
              ...message,
              parts: message.parts.map((part) =>
                part.type === "text"
                  ? { ...part, text: roleplayLinesOf(part.text, names) }
                  : part,
              ),
            }
          : message,
      );
      const messages =
        last && endsOnText
          ? [
              ...past.slice(0, -1),
              {
                ...last,
                parts: [
                  ...last.parts,
                  { type: "text" as const, text: reminder },
                ],
              },
            ]
          : past;
      return streamRoleplayLines(
        adapter.stream({ ...req, messages }, signal),
        names,
      );
    },
  };
}

// How long Ollama keeps the model loaded after a chat request.
export const OLLAMA_KEEP_ALIVE = "10m";

// The adapter of a run whose model note an administrator wrote: the note is
// one more system part, after what the caller already put there (the reply
// length's instruction, when this wraps the length's adapter from inside).
export function withPromptNote(
  adapter: ModelAdapter,
  note: string | undefined,
): ModelAdapter {
  const text = note?.trim();
  if (text === undefined || text === "") return adapter;
  return {
    provider: adapter.provider,
    model: adapter.model,
    ...(adapter.countTokens && {
      countTokens: adapter.countTokens.bind(adapter),
    }),
    stream: (req, signal) =>
      adapter.stream(
        { ...req, system: [...(req.system ?? []), { text }] },
        signal,
      ),
  };
}

// The adapter of a companion's run: no thinking. For Ollama that is
// `think: false` in the request body (`providerOptions`, merged at the top
// level by `@softistx/ai-ollama`; `req.thinking` stays unset so the reply
// length's token ceiling still applies). A Claude call thinks only when the
// request asks, so its adapter is returned as it is.
export function withoutThinking(
  adapter: ModelAdapter,
  model: Pick<ModelDocument, "provider">,
): ModelAdapter {
  if (model.provider !== "ollama") return adapter;
  return {
    provider: adapter.provider,
    model: adapter.model,
    ...(adapter.countTokens && {
      countTokens: adapter.countTokens.bind(adapter),
    }),
    stream: (req, signal) =>
      adapter.stream(
        { ...req, providerOptions: { ...req.providerOptions, think: false } },
        signal,
      ),
  };
}

// The adapter of an Ollama model with its sampler settings (the companion
// default unless an administrator set some): the temperature, unless the
// request sets one, and `top_p`, `min_p`, the repeat and the presence and
// frequency penalties in Ollama's `options`, under any `providerOptions` the
// request already carries. A Claude model's adapter is returned as it is.
export function withSamplers(
  adapter: ModelAdapter,
  model: Pick<ModelDocument, "provider" | "samplers">,
): ModelAdapter {
  if (model.provider !== "ollama") return adapter;
  const samplers = samplersOf(model);
  const options = ollamaOptionsOf(samplers);
  return {
    provider: adapter.provider,
    model: adapter.model,
    ...(adapter.countTokens && {
      countTokens: adapter.countTokens.bind(adapter),
    }),
    stream: (req, signal) => {
      const given = req.providerOptions ?? {};
      const givenOptions =
        typeof given["options"] === "object" && given["options"] !== null
          ? (given["options"] as Record<string, unknown>)
          : {};
      return adapter.stream(
        {
          ...req,
          temperature: req.temperature ?? samplers.temperature,
          providerOptions: {
            // Loaded for ten minutes after each call: no reload between turns.
            keep_alive: OLLAMA_KEEP_ALIVE,
            ...given,
            options: { ...options, ...givenOptions },
          },
        },
        signal,
      );
    },
  };
}
