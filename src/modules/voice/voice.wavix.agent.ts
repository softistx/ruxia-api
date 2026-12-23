import {
  type AgentControl,
  type CallTranscriber,
  WavixUnavailable,
} from "./voice.wavix";

// The sink name the agent is configured with (`WAVIX_AGENT_SINKS`): where a
// transcribe session posts its sentences, `POST /calls/transcripts`.
export const TRANSCRIPT_SINK = "captions";

type Options = {
  baseUrl: string;
  secret: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
};

// The agent's control API over HTTP: `POST /sessions` and `DELETE
// /sessions/<id>`, a bearer secret, no redirect, a short deadline. What the
// agent answers never reaches an error or a log (its body can echo a token).
function sessions(options: Options) {
  const { baseUrl, secret, timeoutMs = 10_000, fetcher = fetch } = options;
  const base = baseUrl.replace(/\/+$/, "");
  const call = async (path: string, init: RequestInit, signal: AbortSignal) => {
    try {
      return await fetcher(`${base}${path}`, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        headers: {
          ...init.headers,
          authorization: `Bearer ${secret}`,
        },
      });
    } catch {
      throw new WavixUnavailable("the agent did not answer");
    }
  };
  return {
    async start(request: object, signal: AbortSignal) {
      const answer = await call(
        "/sessions",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
        },
        signal,
      );
      if (!answer.ok) {
        await answer.body?.cancel();
        throw new WavixUnavailable(`the agent refused: ${answer.status}`);
      }
      const body: unknown = await answer.json().catch(() => null);
      const id = (body as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || id === "" || id.length > 200) {
        throw new WavixUnavailable("the agent answered nonsense");
      }
      return { id };
    },
    async stop(id: string, signal: AbortSignal) {
      const answer = await call(
        `/sessions/${encodeURIComponent(id)}`,
        { method: "DELETE" },
        signal,
      );
      await answer.body?.cancel();
      if (!answer.ok && answer.status !== 404) {
        throw new WavixUnavailable(
          `the agent would not stop: ${answer.status}`,
        );
      }
    },
  };
}

export function httpAgent(options: Options): AgentControl {
  return sessions(options);
}

// Transcribe-only sessions of the same agent: it listens to a room, publishes
// nothing and posts each sentence to the `captions` sink.
export function httpTranscriber(options: Options): CallTranscriber {
  const agent = sessions(options);
  return {
    start: (request, signal) =>
      agent.start(
        { mode: "transcribe", ...request, sink: TRANSCRIPT_SINK },
        signal,
      ),
    stop: agent.stop,
  };
}
