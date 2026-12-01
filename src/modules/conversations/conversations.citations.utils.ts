import { z } from "zod";
import { snippetOf } from "../projects/projects.utils";
import { WEB_SEARCH_TOOL } from "./conversations.utils";

// The longest page title a message shows, in characters.
export const TITLE_CHARS = 300;

// What a message shows of a web source: its address and title, and the passage
// cited (Claude) or the engine's snippet (SearXNG), never the page.
export type WebCitation = {
  url: string;
  title: string | null;
  snippet: string | null;
};

// An http(s) address only: a source a search engine or a model names could be
// `javascript:` or a file, which a client must never be handed as a link.
const webUrl = (url: string) => {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
};

const shown = (source: {
  url: string;
  title?: string | undefined;
  text?: string | undefined;
}): WebCitation[] => {
  const url = webUrl(source.url);
  if (url === undefined) return [];
  const title = source.title?.replace(/\s+/g, " ").trim();
  const snippet = source.text === undefined ? "" : snippetOf(source.text);
  return [
    {
      url,
      title: title ? title.slice(0, TITLE_CHARS) : null,
      snippet: snippet === "" ? null : snippet,
    },
  ];
};

const searchOutput = z.object({
  source: z.literal("web-search"),
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().optional(),
      snippet: z.string().optional(),
    }),
  ),
});

// The web sources a stored part holds: the citations of a Claude text (the
// provider's own `raw` object is never read) and the results of a stored
// `web_search` tool result (an Ollama model's, none for an error or a result of
// another shape).
export function webCitationsOf(part: {
  type: string;
  name?: string;
  isError?: boolean;
  output?: unknown;
  citations?:
    | readonly {
        url: string;
        title?: string | undefined;
        citedText?: string | undefined;
      }[]
    | undefined;
}): WebCitation[] {
  if (part.type === "text") {
    return (part.citations ?? []).flatMap((cited) =>
      shown({ url: cited.url, title: cited.title, text: cited.citedText }),
    );
  }
  if (part.type !== "tool-result" || part.name !== WEB_SEARCH_TOOL) return [];
  if (part.isError === true) return [];
  const parsed = searchOutput.safeParse(part.output);
  if (!parsed.success) return [];
  return parsed.data.results.flatMap((result) =>
    shown({ url: result.url, title: result.title, text: result.snippet }),
  );
}
