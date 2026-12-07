import { type AgentControl, WavixUnavailable } from "./voice.wavix";

// The agent's control API over HTTP: `POST /sessions` and `DELETE
// /sessions/<id>`, a bearer secret, no redirect, a short deadline. What the
// agent answers never reaches an error or a log (its body can echo a token).
export function httpAgent(options: {
  baseUrl: string;
  secret: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): AgentControl {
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
    async start(request, signal) {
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
    async stop(id, signal) {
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
