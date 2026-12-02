import { describe, expect, test } from "bun:test";
import {
  failureOf,
  guardedTransport,
  mcpConnector,
} from "./mcp-servers.connector";

const live = new AbortController().signal;

describe("failureOf", () => {
  test("a refusal the guard recorded wins", () => {
    expect(failureOf(new Error("sdk"), "REDIRECT_REFUSED", live)).toEqual({
      failure: "REDIRECT_REFUSED",
    });
  });

  test("an abort is a TIMEOUT", () => {
    const aborted = AbortSignal.abort();
    expect(failureOf(new Error("x"), undefined, aborted)).toEqual({
      failure: "TIMEOUT",
    });
  });

  test("any other error is UNREACHABLE, its text never kept", () => {
    expect(
      failureOf(new Error("ECONNREFUSED 10.0.0.1"), undefined, live),
    ).toEqual({ failure: "UNREACHABLE" });
  });
});

describe("guardedTransport", () => {
  test("builds an http transport whose fetch is the guard", async () => {
    const refused: string[] = [];
    const make = guardedTransport(
      { allowedHosts: [] },
      { resolve: async () => ["10.0.0.9"], fetch },
    );
    const transport = make(
      {
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: "Bearer t" },
        prefix: "mcp_docs_",
      },
      (code) => refused.push(code),
    );
    expect(transport).toMatchObject({
      type: "http",
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer t" },
    });
    if (transport.type !== "http" || transport.fetch === undefined) {
      throw new Error("no guarded fetch");
    }
    await expect(
      transport.fetch("https://mcp.example.com/mcp"),
    ).rejects.toThrow();
    expect(refused).toEqual(["ADDRESS_REFUSED"]);
  });
});

describe("mcpConnector", () => {
  test("a refused address becomes a failure, with no network", async () => {
    const connector = mcpConnector(
      guardedTransport(
        { allowedHosts: [] },
        {
          resolve: async () => ["127.0.0.1"],
          fetch: (() => {
            throw new Error("must not be reached");
          }) as unknown as typeof fetch,
        },
      ),
    );
    const result = await connector.connect(
      { url: "https://mcp.example.com/mcp", headers: {}, prefix: "mcp_x_" },
      live,
    );
    expect(result).toEqual({ ok: false, failure: "ADDRESS_REFUSED" });
  });
});
