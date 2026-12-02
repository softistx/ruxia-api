import {
  AiError,
  type ModelAdapter,
  type ModelEvent,
  type Usage,
} from "@softistx/ai-core";
import type { ModelAdapters } from "../src/modules/conversations";

// A model that writes `text` and then waits, as a long answer does, until it
// is aborted (a stop, or the server going down): its stream then ends with no
// finish, and the run ends `aborted`.
export function stallingModel(text = "partial"): ModelAdapter {
  return {
    provider: "test",
    model: "stalling",
    async *stream(_request, signal): AsyncGenerator<ModelEvent> {
      yield { type: "text-delta", text, start: true };
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };
}

// Adapters that answer each catalogue model (by its provider's model id) with
// its own scripted model, and count the calls per id.
export function adaptersByModel(
  models: Record<string, ModelAdapter>,
): ModelAdapters {
  return {
    adapterFor: ({ providerModel }) => {
      const model = models[providerModel];
      if (!model) throw new Error(`no model scripted for ${providerModel}`);
      return model;
    },
  };
}

export const providerFailure = () =>
  new AiError("MODEL_ERROR", "the provider failed");

// A model that answers as `inner` does, but only once `release()` is called:
// the run is held until then, so a spec can read the state of a run in flight
// without racing the model.
export function gatedModel(inner: ModelAdapter) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const model: ModelAdapter = {
    provider: inner.provider,
    model: inner.model,
    async *stream(request, signal): AsyncGenerator<ModelEvent> {
      await gate;
      yield* inner.stream(request, signal);
    },
  };
  return { model, release };
}

// A Claude model that searched the web at the provider: its two blocks (the
// search and its result), then `text` with the sources it cites, and `searches`
// counted in the usage.
export function searchedModel(options: {
  text: string;
  searches: number;
  citations: { url: string; title?: string; citedText?: string }[];
  usage: Usage;
}): ModelAdapter {
  return {
    provider: "anthropic",
    model: "searched",
    async *stream(): AsyncGenerator<ModelEvent> {
      yield {
        type: "server-tool",
        provider: "anthropic",
        block: { type: "server_tool_use", id: "srv_1", name: "web_search" },
      };
      yield {
        type: "server-tool",
        provider: "anthropic",
        block: {
          type: "web_search_tool_result",
          tool_use_id: "srv_1",
          content: [{ type: "web_search_result", encrypted_content: "opaque" }],
        },
      };
      yield { type: "text-delta", text: options.text, start: true };
      for (const cited of options.citations) {
        yield {
          type: "citation",
          citation: { type: "web", ...cited, raw: { opaque: true } },
        };
      }
      yield {
        type: "usage",
        usage: { ...options.usage, webSearches: options.searches },
      };
      yield { type: "finish", reason: "end" };
    },
  };
}

// A model that answers its calls in turn with `models` (call 1 with the first,
// call 2 with the second...; the last answers any later call): a run that
// searches, is stopped, and a later turn, each with its own script.
export function inSequence(...models: ModelAdapter[]): ModelAdapter {
  let calls = 0;
  return {
    provider: "test",
    model: "in-sequence",
    stream: (request, signal) => {
      const model = models[Math.min(calls, models.length - 1)];
      calls += 1;
      if (model === undefined) throw new Error("no model in the sequence");
      return model.stream(request, signal);
    },
  };
}

// A model that writes `text`, after the provider blocks of a search when
// `searched`, then waits until it is aborted; `ready` settles once it waits.
export function stallingAfter(text = "partial", searched = true) {
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const model: ModelAdapter = {
    provider: "anthropic",
    model: "stalling-after",
    async *stream(_request, signal): AsyncGenerator<ModelEvent> {
      if (searched) {
        yield {
          type: "server-tool",
          provider: "anthropic",
          block: { type: "server_tool_use", id: "srv_1", name: "web_search" },
        };
      }
      yield { type: "text-delta", text, start: true };
      started();
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };
  return { model, ready };
}
