import { searxngWebSearch } from "../modules/conversations/conversations.web-search";
import { env } from "./env";

// The search an Ollama model is given: the SearXNG instance of `SEARXNG_URL`
// (deploy/searxng); none without it.
export const serverWebSearch = searxngWebSearch({ baseUrl: env.SEARXNG_URL });
