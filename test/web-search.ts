import type { WebSearchTools } from "../src/modules/conversations";

// A web search that offers no tool: what a spec gets unless it scripts one.
export const noWebSearch: WebSearchTools = { toolsFor: () => [] };
