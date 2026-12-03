import { expect, test } from "bun:test";
import { accessFetch, ollamaAccessFetch } from "./ollama-access";

const access = {
  baseUrl: "https://ollama.example.test",
  clientId: "id-1",
  clientSecret: "secret-1",
};

function recorder() {
  const seen: {
    url: string;
    headers: Headers;
    init: RequestInit | undefined;
  }[] = [];
  const base = (async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    seen.push({
      init,
      url,
      headers: new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ),
    });
    return new Response("ok");
  }) as typeof fetch;
  return { seen, base };
}

test("adds both headers for the Ollama origin", async () => {
  const { seen, base } = recorder();
  await accessFetch(access, base)("https://ollama.example.test/api/tags");
  expect(seen[0]?.headers.get("cf-access-client-id")).toBe("id-1");
  expect(seen[0]?.headers.get("cf-access-client-secret")).toBe("secret-1");
});

test("does not follow redirects for the Ollama origin, and leaves other origins' init alone", async () => {
  const { seen, base } = recorder();
  const wrapped = accessFetch(access, base);
  await wrapped("https://ollama.example.test/api/tags");
  await wrapped("https://api.anthropic.com/v1/messages", { method: "POST" });
  expect(seen[0]?.init?.redirect).toBe("manual");
  expect(seen[1]?.init).toEqual({ method: "POST" });
});

test("adds no header for another origin", async () => {
  const { seen, base } = recorder();
  await accessFetch(access, base)("https://api.anthropic.com/v1/messages");
  expect(seen[0]?.headers.get("cf-access-client-id")).toBeNull();
  expect(seen[0]?.headers.get("cf-access-client-secret")).toBeNull();
});

test("keeps the headers the request already has (init and URL input)", async () => {
  const { seen, base } = recorder();
  await accessFetch(access, base)(
    new URL("https://ollama.example.test/api/chat"),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
    },
  );
  expect(seen[0]?.headers.get("content-type")).toBe("application/json");
  expect(seen[0]?.headers.get("cf-access-client-id")).toBe("id-1");
});

test("a Request input keeps its headers and gets the two", async () => {
  const { seen, base } = recorder();
  const request = new Request("https://ollama.example.test/api/chat", {
    method: "POST",
    headers: { "x-keep": "yes" },
  });
  await accessFetch(access, base)(request);
  expect(seen[0]?.headers.get("x-keep")).toBe("yes");
  expect(seen[0]?.headers.get("cf-access-client-secret")).toBe("secret-1");
});

test("ollamaAccessFetch is undefined without the base URL or a credential", () => {
  const ok = { baseUrl: access.baseUrl, clientId: "a", clientSecret: "b" };
  expect(ollamaAccessFetch(ok)).toBeFunction();
  expect(ollamaAccessFetch({ ...ok, clientId: undefined })).toBeUndefined();
  expect(ollamaAccessFetch({ ...ok, clientSecret: undefined })).toBeUndefined();
  expect(ollamaAccessFetch({ ...ok, baseUrl: undefined })).toBeUndefined();
});
