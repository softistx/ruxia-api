import { describe, expect, jest, test } from "bun:test";
import {
  checkUrl,
  type GuardCode,
  type GuardPorts,
  guardedFetch,
  isBlockedAddress,
  McpGuardError,
} from "./mcp-servers.address";
import { HEADERS_MS, MAX_RESPONSE_BYTES } from "./mcp-servers.limits";

const none = { allowedHosts: [] };

describe("isBlockedAddress", () => {
  test.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::10.0.0.1",
    "::7f00:1",
    "2002:7f00:1::",
    "2001:0:4136:e378::1",
    "64:ff9b:1::1",
    "fec0::1",
    "::ffff:0:7f00:1",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  test.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700::1111"])(
    "lets %s through",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );

  test("a name is not an address", () => {
    expect(isBlockedAddress("example.com")).toBe(false);
  });
});

describe("checkUrl", () => {
  test("accepts https on a public host", () => {
    expect(checkUrl("https://mcp.example.com/mcp", none).ok).toBe(true);
  });

  test.each([
    "http://mcp.example.com/mcp",
    "ftp://mcp.example.com",
    "https://user:pass@mcp.example.com",
    "https://127.0.0.1/mcp",
    "https://[::1]/mcp",
    "https://10.0.0.5/mcp",
    "not a url",
  ])("refuses %s", (url) => {
    expect(checkUrl(url, none).ok).toBe(false);
  });

  test("an allow-listed host may be private or plain http", () => {
    const policy = { allowedHosts: ["10.0.0.5", "mcp.internal"] };
    expect(checkUrl("http://10.0.0.5:8080/mcp", policy).ok).toBe(true);
    expect(checkUrl("http://mcp.internal/mcp", policy).ok).toBe(true);
    expect(checkUrl("http://other.internal/mcp", policy).ok).toBe(false);
  });
});

function ports(
  answer: () => Response | Promise<Response>,
  addresses: readonly string[] = ["93.184.216.34"],
) {
  const refused: GuardCode[] = [];
  const fetched: { input: unknown; init: RequestInit | undefined }[] = [];
  const guard: GuardPorts = {
    resolve: async () => addresses,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      fetched.push({ input, init });
      return answer();
    }) as typeof fetch,
    onRefused: (code) => refused.push(code),
  };
  return { guard, refused, fetched };
}

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return error instanceof McpGuardError ? error.code : "other";
  }
  return "none";
};

describe("guardedFetch", () => {
  test("passes a public https request through and keeps the body", async () => {
    const { guard, refused } = ports(() => new Response("hello"));
    const response = await guardedFetch(none, guard)("https://mcp.example.com");
    expect(await response.text()).toBe("hello");
    expect(refused).toEqual([]);
  });

  test("refuses a private IP literal without connecting", async () => {
    const { guard, refused, fetched } = ports(() => new Response("x"));
    const run = guardedFetch(none, guard)("https://169.254.169.254/latest");
    expect(await codeOf(run)).toBe("ADDRESS_REFUSED");
    expect(refused).toEqual(["ADDRESS_REFUSED"]);
    expect(fetched).toEqual([]);
  });

  test("refuses a host whose DNS answer holds a private address", async () => {
    const { guard, fetched } = ports(
      () => new Response("x"),
      ["93.184.216.34", "10.0.0.7"],
    );
    const run = guardedFetch(none, guard)("https://rebind.example.com");
    expect(await codeOf(run)).toBe("ADDRESS_REFUSED");
    expect(fetched).toEqual([]);
  });

  test("refuses a host that resolves to nothing", async () => {
    const { guard } = ports(() => new Response("x"), []);
    const run = guardedFetch(none, guard)("https://nothing.example.com");
    expect(await codeOf(run)).toBe("ADDRESS_REFUSED");
  });

  test("refuses plain http", async () => {
    const { guard } = ports(() => new Response("x"));
    const run = guardedFetch(none, guard)("http://mcp.example.com");
    expect(await codeOf(run)).toBe("ADDRESS_REFUSED");
  });

  test("an allow-listed host skips the DNS check", async () => {
    const { guard, fetched } = ports(() => new Response("ok"), ["10.0.0.7"]);
    const policy = { allowedHosts: ["mcp.internal"] };
    const response = await guardedFetch(policy, guard)("http://mcp.internal/");
    expect(response.status).toBe(200);
    expect(fetched).toHaveLength(1);
  });

  test("never follows a redirect", async () => {
    const { guard, refused, fetched } = ports(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/" },
        }),
    );
    const run = guardedFetch(none, guard)("https://mcp.example.com");
    expect(await codeOf(run)).toBe("REDIRECT_REFUSED");
    expect(refused).toEqual(["REDIRECT_REFUSED"]);
    expect(fetched[0]?.init?.redirect).toBe("manual");
  });

  test("errors the body stream past the cap", async () => {
    const chunk = new Uint8Array(MAX_RESPONSE_BYTES / 2 + 1);
    const { guard, refused } = ports(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(chunk);
              controller.enqueue(chunk);
              controller.close();
            },
          }),
        ),
    );
    const response = await guardedFetch(none, guard)("https://mcp.example.com");
    expect(await codeOf(response.arrayBuffer())).toBe("RESPONSE_TOO_LARGE");
    expect(refused).toContain("RESPONSE_TOO_LARGE");
  });

  test("passes a request object's URL through the same checks", async () => {
    const { guard } = ports(() => new Response("x"));
    const run = guardedFetch(none, guard)(new Request("http://127.0.0.1/"));
    expect(await codeOf(run)).toBe("ADDRESS_REFUSED");
  });

  test("an outer abort reaches the request", async () => {
    const { guard } = ports(
      () =>
        new Promise<Response>(() => {
          // never answers
        }),
    );
    const controller = new AbortController();
    const fetching = guardedFetch(none, {
      ...guard,
      fetch: ((_: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          if (init?.signal?.aborted) reject(new Error("aborted"));
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        })) as typeof fetch,
    })("https://mcp.example.com", { signal: controller.signal });
    controller.abort();
    expect(await codeOf(fetching)).toBe("other");
  });

  test("no header within the limit is refused TIMEOUT", async () => {
    jest.useFakeTimers();
    try {
      const { guard, refused } = ports(() => new Response("never"));
      const fetching = guardedFetch(none, {
        ...guard,
        fetch: ((_: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          })) as typeof fetch,
      })("https://mcp.example.com");
      const outcome = codeOf(fetching);
      // Let the address check finish, so the header timer exists.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      jest.advanceTimersByTime(HEADERS_MS + 1);
      expect(await outcome).toBe("TIMEOUT");
      expect(refused).toEqual(["TIMEOUT"]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("an outer abort after the headers ends the body", async () => {
    const { guard } = ports(() => new Response("x"));
    const controller = new AbortController();
    let aborted = false;
    const response = await guardedFetch(none, {
      ...guard,
      fetch: ((_: unknown, init?: RequestInit) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return Promise.resolve(
          new Response(
            new ReadableStream({
              pull(c) {
                if (aborted) c.error(new Error("aborted"));
                else c.enqueue(new Uint8Array([1]));
              },
            }),
          ),
        );
      }) as typeof fetch,
    })("https://mcp.example.com", { signal: controller.signal });
    const reader = response.body?.getReader();
    await reader?.read();
    controller.abort();
    expect(aborted).toBe(true);
  });

  test("cancelling a streaming body aborts the request and resolves", async () => {
    let aborted = false;
    const { guard } = ports(() => new Response("x"));
    const response = await guardedFetch(none, {
      ...guard,
      fetch: ((_: unknown, init?: RequestInit) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return Promise.resolve(
          new Response(
            new ReadableStream({
              pull(c) {
                if (aborted) c.error(new Error("aborted"));
                else c.enqueue(new Uint8Array([1]));
              },
            }),
          ),
        );
      }) as typeof fetch,
    })("https://mcp.example.com");
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    expect(aborted).toBe(true);
  });

  test("the cap aborts the request", async () => {
    let aborted = false;
    const { guard } = ports(() => new Response("x"));
    const response = await guardedFetch(none, {
      ...guard,
      fetch: ((_: unknown, init?: RequestInit) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return Promise.resolve(
          new Response(new Uint8Array(MAX_RESPONSE_BYTES + 1)),
        );
      }) as typeof fetch,
    })("https://mcp.example.com");
    expect(await codeOf(response.arrayBuffer())).toBe("RESPONSE_TOO_LARGE");
    expect(aborted).toBe(true);
  });
});
