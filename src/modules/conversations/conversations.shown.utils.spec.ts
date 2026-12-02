import { describe, expect, test } from "bun:test";
import {
  actionIdsOf,
  shownParts,
  shownRole,
  shownStatus,
} from "./conversations.shown.utils";
import type { StoredPart } from "./models";

const proposal = (id: string): StoredPart => ({
  type: "proposed-action",
  id,
  tool: "remember",
  input: { text: "Hi" },
  summary: "Remember: Hi",
  expiresAt: 1,
});

describe("proposed actions in parts", () => {
  test("the ids are the proposed parts' ids, in order", () => {
    expect(
      actionIdsOf([proposal("a"), { type: "text", text: "x" }, proposal("b")]),
    ).toEqual(["a", "b"]);
  });

  test("a proposal shows as a card with its live status; an unknown one reads expired", () => {
    expect(
      shownParts(
        [proposal("a"), proposal("gone")],
        new Map([["a", "confirmed" as const]]),
      ),
    ).toEqual([
      {
        __typename: "MessageProposedActionPart",
        actionId: "a",
        tool: "remember",
        summary: "Remember: Hi",
        status: "CONFIRMED",
      },
      {
        __typename: "MessageProposedActionPart",
        actionId: "gone",
        tool: "remember",
        summary: "Remember: Hi",
        status: "EXPIRED",
      },
    ]);
  });

  test("an artifact tool's result shows as an artifact card, never its content", () => {
    const output = {
      artifactId: "a1",
      version: 2,
      kind: "html",
      title: "Page",
    };
    expect(
      shownParts(
        [
          {
            type: "tool-result",
            callId: "c",
            name: "update_artifact",
            isError: false,
            output,
          },
          {
            type: "tool-result",
            callId: "d",
            name: "create_artifact",
            isError: true,
            error: { code: "TOOL_FAILED", message: "no" },
          },
        ],
        new Map(),
      ),
    ).toEqual([
      {
        __typename: "MessageArtifactPart",
        artifactId: "a1",
        version: 2,
        kind: "HTML",
        title: "Page",
      },
    ]);
  });

  test("tool calls and results are not shown", () => {
    expect(
      shownParts(
        [
          { type: "tool-call", id: "c", name: "remember", input: {} },
          {
            type: "tool-result",
            callId: "c",
            name: "remember",
            isError: false,
            output: {},
          },
        ],
        new Map(),
      ),
    ).toEqual([]);
  });
});

describe("web citations in parts", () => {
  const cited = (url: string, citedText?: string) => ({
    type: "text" as const,
    text: "Said.",
    citations: [{ type: "web" as const, url, ...(citedText && { citedText }) }],
  });

  test("a text shows its sources right after it, once each", () => {
    const shown = shownParts(
      [cited("https://a.test/", "Seen."), cited("https://a.test/", "Seen.")],
      new Map(),
    ).map((part) => part.__typename);
    expect(shown).toEqual([
      "MessageTextPart",
      "MessageWebCitationPart",
      "MessageTextPart",
    ]);
  });

  test("a web_search result shows its results", () => {
    expect(
      shownParts(
        [
          {
            type: "tool-result",
            callId: "c",
            name: "web_search",
            isError: false,
            output: {
              source: "web-search",
              results: [{ type: "web", url: "https://a.test/", title: "A" }],
            },
          },
        ],
        new Map(),
      ),
    ).toEqual([
      {
        __typename: "MessageWebCitationPart",
        url: "https://a.test/",
        title: "A",
        snippet: null,
      },
    ]);
  });

  test("the provider's blocks are never shown", () => {
    expect(
      shownParts(
        [{ type: "server-tool", provider: "anthropic", block: { a: 1 } }],
        new Map(),
      ),
    ).toEqual([]);
  });
});

describe("role and status", () => {
  test("map to the schema's enums", () => {
    expect(shownRole("user")).toBe("USER");
    expect(shownRole("assistant")).toBe("ASSISTANT");
    expect(shownStatus("streaming")).toBe("STREAMING");
  });
});

describe("citations in parts", () => {
  const result = (name: string, output: unknown): StoredPart => ({
    type: "tool-result",
    callId: "c",
    name,
    isError: false,
    output,
  });
  const cited = {
    documentId: "d1",
    name: "Notes.md",
    snippet: "hi",
    score: 0.8,
  };

  test("a search_project result shows one citation per passage, in place", () => {
    expect(
      shownParts(
        [
          { type: "text", text: "Before" },
          result("search_project", {
            notice: "x",
            results: [
              { documentId: "d1", name: "Notes.md", text: "hi", score: 0.8 },
              { documentId: "d2", name: "Notes.md", text: "hi", score: 0.8 },
            ],
          }),
          { type: "text", text: "After" },
        ],
        new Map(),
      ),
    ).toEqual([
      { __typename: "MessageTextPart", text: "Before" },
      { __typename: "MessageCitationPart", ...cited },
      { __typename: "MessageCitationPart", ...cited, documentId: "d2" },
      { __typename: "MessageTextPart", text: "After" },
    ]);
  });

  test("any other tool result stays hidden, and so does an unreadable one", () => {
    expect(shownParts([result("remember", { id: "a" })], new Map())).toEqual(
      [],
    );
    expect(shownParts([result("search_project", "junk")], new Map())).toEqual(
      [],
    );
  });
});
