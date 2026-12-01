import type { AnyTool } from "@softistx/ai-core";
import type { McpServerTool } from "../../generated/graphql/resolvers";
import { toolPrefix } from "./mcp-servers.rules";

// The longest tool name a model accepts.
const MODEL_NAME_MAX = 64;
// The first characters kept of a server's description (untrusted text).
const DESCRIPTION_MAX = 300;

// What the admin's test shows of one listed tool (listed with an empty prefix,
// so `tool.name` is the server's own). A tool is read-only when it asks for no
// confirmation (the server's `readOnlyHint`).
export function toolView(
  tool: Pick<AnyTool, "name" | "description" | "confirm">,
  slug: string,
  allowList: readonly string[],
): McpServerTool {
  const modelName = `${toolPrefix(slug)}${tool.name}`;
  return {
    name: tool.name,
    modelName: modelName.length <= MODEL_NAME_MAX ? modelName : null,
    description: (tool.description ?? "").slice(0, DESCRIPTION_MAX),
    readOnly: tool.confirm !== true,
    allowed: allowList.includes(tool.name),
  };
}

// A run's tool, with a confirmation line that names the server and the
// server's own tool name.
export const withSummary = (
  tool: AnyTool,
  serverName: string,
  slug: string,
): AnyTool => {
  const listed = tool.name.slice(toolPrefix(slug).length);
  return { ...tool, summarize: () => `${serverName}: ${listed}` };
};

// The failure a thrown error stands for in a warning: its code alone.
export const codeOf = (error: unknown): string =>
  error instanceof Error && error.name !== "Error" ? error.name : "ERROR";

// A run's MCP kit with nothing in it.
export const noKit = () => ({
  tools: [] as AnyTool[],
  close: (): Promise<void> => Promise.resolve(),
});
