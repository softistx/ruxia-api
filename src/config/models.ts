import { serverAdapters } from "../modules/conversations/conversations.adapters";
import { env } from "./env";
import { ollamaAccessFetch } from "./ollama-access";

// The Ollama server's fetch: it carries the Cloudflare Access service token
// when both `OLLAMA_ACCESS_*` variables are set, and only for that origin.
export const ollamaFetch = ollamaAccessFetch({
  baseUrl: env.OLLAMA_BASE_URL,
  clientId: env.OLLAMA_ACCESS_CLIENT_ID,
  clientSecret: env.OLLAMA_ACCESS_CLIENT_SECRET,
});

// The adapters the server runs: `ANTHROPIC_API_KEY` and `OLLAMA_BASE_URL`.
export const serverModels = serverAdapters({
  anthropicKey: env.ANTHROPIC_API_KEY,
  ollamaBaseUrl: env.OLLAMA_BASE_URL,
  ...(ollamaFetch && { ollamaFetch }),
});
