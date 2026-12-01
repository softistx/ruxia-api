import { describe, expect, test } from "bun:test";
import { webCitationsOf, webUrl } from "./conversations.citations.utils";

const result = (output: unknown, extra = {}) => ({
  type: "tool-result",
  name: "web_search",
  isError: false,
  output,
  ...extra,
});

describe("webCitationsOf", () => {
  test("a text's citations: address, title and cited passage, never the provider's object", () => {
    expect(
      webCitationsOf({
        type: "text",
        citations: [
          {
            url: "https://a.test/x",
            title: " A \n page ",
            citedText: "Quoted.",
          },
          { url: "https://b.test/y" },
        ],
      }),
    ).toEqual([
      { url: "https://a.test/x", title: "A page", snippet: "Quoted." },
      { url: "https://b.test/y", title: null, snippet: null },
    ]);
  });

  test("only http and https addresses are kept", () => {
    expect(
      webCitationsOf({
        type: "text",
        citations: [
          { url: "javascript:alert(1)" },
          { url: "file:///etc/passwd" },
          { url: "not a url" },
          { url: "http://ok.test/" },
        ],
      }),
    ).toEqual([{ url: "http://ok.test/", title: null, snippet: null }]);
  });

  test("a snippet is cut at 400 characters", () => {
    const [cited] = webCitationsOf({
      type: "text",
      citations: [{ url: "https://a.test/", citedText: "word ".repeat(200) }],
    });
    expect(cited?.snippet?.length).toBeLessThanOrEqual(401);
    expect(cited?.snippet?.endsWith("…")).toBe(true);
  });

  test("a web_search tool result gives its results; an error or another shape gives none", () => {
    const output = {
      source: "web-search",
      query: "q",
      results: [
        { type: "web", url: "https://a.test/", title: "A", snippet: "Seen." },
      ],
    };
    expect(webCitationsOf(result(output))).toEqual([
      { url: "https://a.test/", title: "A", snippet: "Seen." },
    ]);
    expect(webCitationsOf(result(output, { isError: true }))).toEqual([]);
    expect(webCitationsOf(result({ results: [] }))).toEqual([]);
    expect(webCitationsOf(result("text"))).toEqual([]);
    expect(webCitationsOf(result(output, { name: "search_project" }))).toEqual(
      [],
    );
    expect(webCitationsOf({ type: "thinking" })).toEqual([]);
  });
});

describe("webUrl", () => {
  test("is trimmed and normalised, and refused past 2048 characters", () => {
    expect(webUrl(" https://A.test/x ")).toBe("https://a.test/x");
    expect(webUrl(`https://a.test/${"x".repeat(2100)}`)).toBeUndefined();
    expect(webUrl("ftp://a.test/")).toBeUndefined();
  });
});
