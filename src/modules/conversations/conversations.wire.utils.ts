import { isMcpToolName } from "../mcp-servers/mcp-servers.rules";
import { searchResultsOf, webSource } from "./conversations.citations.utils";
import { WEB_SEARCH_TOOL } from "./conversations.utils";

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A citation as a client may read it: its http(s) address, title and cited
// passage, never the provider's own `raw` object (none when the address is not
// http(s)).
const safeCitation = (citation: unknown): Obj[] => {
  if (!isObj(citation) || typeof citation["url"] !== "string") return [];
  const str = (value: unknown) =>
    typeof value === "string" ? value : undefined;
  return webSource({
    url: citation["url"],
    title: str(citation["title"]),
    text: str(citation["citedText"]),
  }).map((source) => ({
    type: "web",
    url: source.url,
    ...(source.title !== null && { title: source.title }),
    ...(source.snippet !== null && { citedText: source.snippet }),
  }));
};

// An MCP tool's result reduced to its outcome: a server's output is its own
// text, which a client never reads (the model has it); a failure keeps only the
// SDK's code.
const mcpResult = (result: Obj): Obj => {
  const { output: _output, error, ...rest } = result;
  if (result["isError"] !== true) return { ...rest, output: { source: "mcp" } };
  const code =
    isObj(error) && typeof error["code"] === "string"
      ? error["code"]
      : "TOOL_FAILED";
  return { ...rest, error: { code, message: code } };
};

// A `web_search` result reduced to what a client reads: the query and the
// http(s) results with their title and snippet, whatever else the tool said.
const safeResult = (result: Obj): Obj => {
  if (typeof result["name"] === "string" && isMcpToolName(result["name"])) {
    return mcpResult(result);
  }
  if (result["name"] !== WEB_SEARCH_TOOL || result["isError"] === true) {
    return result;
  }
  const found = searchResultsOf(result["output"]);
  return {
    ...result,
    output: {
      query: found?.query ?? "",
      results: (found?.results ?? []).map((source) => ({
        url: source.url,
        ...(source.title !== null && { title: source.title }),
        ...(source.snippet !== null && { snippet: source.snippet }),
      })),
    },
  };
};

// The parts of a message as a client may read them: no `server-tool` block, no
// `raw` on a citation, a `web_search` result reduced.
const safeParts = (parts: readonly unknown[]): unknown[] =>
  parts.flatMap((part) => {
    if (!isObj(part) || part["type"] === "server-tool") {
      return isObj(part) ? [] : [part];
    }
    if (part["type"] === "tool-result") return [safeResult(part)];
    if (part["type"] === "text" && Array.isArray(part["citations"])) {
      const { citations, ...rest } = part;
      const kept = (citations as unknown[]).flatMap(safeCitation);
      return [kept.length === 0 ? rest : { ...rest, citations: kept }];
    }
    return [part];
  });

// What the run's SSE stream may carry (`GET /runs/:runId/events`): the event
// the SDK logged with what a provider or a tool said left out, or undefined for
// an event that is not for a client at all (a provider's `server-tool` block).
// A comment (the heartbeat) and every other event pass unchanged.
export function wireSafe<T>(item: T): T | undefined {
  if (!isObj(item) || !isObj(item["data"])) return item;
  const data = item["data"];
  switch (data["type"]) {
    case "server-tool":
      return undefined;
    case "citation": {
      const [citation] = safeCitation(data["citation"]);
      return citation === undefined
        ? undefined
        : { ...item, data: { ...data, citation } };
    }
    case "tool-result":
      return isObj(data["result"])
        ? { ...item, data: { ...data, result: safeResult(data["result"]) } }
        : item;
    case "message": {
      const message = data["message"];
      return isObj(message) && Array.isArray(message["parts"])
        ? {
            ...item,
            data: {
              ...data,
              message: { ...message, parts: safeParts(message["parts"]) },
            },
          }
        : item;
    }
    default:
      return item;
  }
}
