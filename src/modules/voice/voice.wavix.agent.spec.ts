import { describe, expect, test } from "bun:test";
import { WavixUnavailable } from "./voice.wavix";
import { httpAgent, httpTranscriber } from "./voice.wavix.agent";

const signal = new AbortController().signal;
const start = {
  token: "tok",
  relay: "https://relay.test/wavix/ruxia/r",
  room: "r",
  user: "u-1",
  brain: "main",
  language: "fr",
};

function agentOver(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  }) as unknown as typeof fetch;
  return {
    calls,
    agent: httpAgent({
      baseUrl: "http://agent.test:7451/",
      secret: "s3cret",
      fetcher,
    }),
  };
}

describe("httpAgent", () => {
  test("starts a session with the bearer secret and answers its id", async () => {
    const { agent, calls } = agentOver(() => Response.json({ id: "a-1" }));
    expect(await agent.start(start, signal)).toEqual({ id: "a-1" });
    expect(calls[0]?.url).toBe("http://agent.test:7451/sessions");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.redirect).toBe("manual");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer s3cret",
    );
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual(start);
  });

  test("a refusal or nonsense is unavailable and never carries what the agent said", async () => {
    const refused = agentOver(() => new Response("token=tok", { status: 400 }));
    const error = await refused.agent.start(start, signal).catch((e) => e);
    expect(error).toBeInstanceOf(WavixUnavailable);
    expect(String(error.message)).not.toContain("tok");
    const nonsense = agentOver(() => Response.json({ nope: true }));
    await expect(nonsense.agent.start(start, signal)).rejects.toBeInstanceOf(
      WavixUnavailable,
    );
  });

  test("a network failure is unavailable", async () => {
    const agent = httpAgent({
      baseUrl: "http://agent.test",
      secret: "s",
      fetcher: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    await expect(agent.start(start, signal)).rejects.toBeInstanceOf(
      WavixUnavailable,
    );
  });

  test("stops a session, and an agent already gone (404) is not an error", async () => {
    const { agent, calls } = agentOver(
      () => new Response(null, { status: 404 }),
    );
    await agent.stop("a/1", signal);
    expect(calls[0]?.url).toBe("http://agent.test:7451/sessions/a%2F1");
    expect(calls[0]?.init.method).toBe("DELETE");
    const failing = agentOver(() => new Response(null, { status: 500 }));
    await expect(failing.agent.stop("a-1", signal)).rejects.toBeInstanceOf(
      WavixUnavailable,
    );
  });
});

describe("httpTranscriber", () => {
  const request = {
    token: "tok",
    relay: "https://relay.test/wavix/ruxia/c-1",
    room: "c-1",
    listen: "all" as const,
    language: "auto",
  };

  function transcriberOver(answer: () => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answer();
    }) as unknown as typeof fetch;
    return {
      calls,
      transcriber: httpTranscriber({
        baseUrl: "http://agent.test:7451",
        secret: "s3cret",
        fetcher,
      }),
    };
  }

  test("starts a transcribe session that posts to the captions sink", async () => {
    const { transcriber, calls } = transcriberOver(() =>
      Response.json({ id: "t-1" }, { status: 201 }),
    );
    expect(await transcriber.start(request, signal)).toEqual({ id: "t-1" });
    expect(calls[0]?.url).toBe("http://agent.test:7451/sessions");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer s3cret",
    );
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      mode: "transcribe",
      ...request,
      sink: "captions",
    });
  });

  test("a busy agent is unavailable, and stopping a gone session is not an error", async () => {
    const busy = transcriberOver(() => new Response(null, { status: 503 }));
    await expect(
      busy.transcriber.start(request, signal),
    ).rejects.toBeInstanceOf(WavixUnavailable);
    const gone = transcriberOver(() => new Response(null, { status: 404 }));
    await gone.transcriber.stop("t-1", signal);
    expect(gone.calls[0]?.init.method).toBe("DELETE");
  });
});
