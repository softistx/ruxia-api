import { type AnyTool, jsonSchemaTool } from "@softistx/ai-core";
import type { Viewer } from "../src/auth/viewer";
import { appMongo } from "../src/config/db";
import { mcpHeaderSealer } from "../src/config/mcp";
import {
  type McpConnection,
  type McpConnector,
  type McpFailure,
  McpServersService,
  type McpTarget,
} from "../src/modules/mcp-servers";

// A tool of a fake MCP server, as the server names it. `readOnly` is the
// server's `readOnlyHint`: any other tool asks for a confirmation. `calls`
// records the inputs it ran with.
export function fakeTool(
  name: string,
  options: { readOnly?: boolean; description?: string } = {},
) {
  const calls: unknown[] = [];
  const tool = jsonSchemaTool({
    name,
    description: options.description ?? `The ${name} tool.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: true },
    confirm: options.readOnly !== true,
    execute: (input: unknown) => {
      calls.push(input);
      return { ok: true, tool: name };
    },
  });
  return { tool, calls };
}

// What a fake server answers to a connection: its tools, or a failure.
export type FakeServer =
  | { tools: readonly AnyTool[] }
  | { failure: McpFailure; tool?: string };

// A connector scripted by address: it applies the target's allow-list and
// prefix as the real one does, and records every connection and closing, so a
// spec checks that a run left nothing open.
export function fakeConnector(servers: Record<string, FakeServer> = {}) {
  const connects: McpTarget[] = [];
  let open = 0;
  const connector: McpConnector = {
    connect: async (target) => {
      connects.push(target);
      const server = servers[target.url];
      if (server === undefined) {
        return { ok: false, failure: "UNREACHABLE" } satisfies McpConnection;
      }
      if ("failure" in server) {
        return {
          ok: false,
          failure: server.failure,
          ...(server.tool !== undefined && { tool: server.tool }),
        } satisfies McpConnection;
      }
      open += 1;
      let closed = false;
      const tools = server.tools
        .filter(
          (tool) =>
            target.include === undefined || target.include.includes(tool.name),
        )
        .map((tool) => ({ ...tool, name: `${target.prefix}${tool.name}` }));
      return {
        ok: true,
        tools,
        close: async () => {
          if (!closed) open -= 1;
          closed = true;
        },
      } satisfies McpConnection;
    },
  };
  return { connector, connects, openCount: () => open };
}

// The MCP service of a viewer for specs, over `connector`; `allowedHosts`
// lets a spec register a private or plain-http address.
export function mcpServiceOf(
  viewer: Viewer,
  connector: McpConnector,
  options: {
    allowedHosts?: readonly string[];
    warn?: (m: string) => void;
  } = {},
) {
  return new McpServersService(
    appMongo,
    connector,
    mcpHeaderSealer,
    { allowedHosts: options.allowedHosts ?? [] },
    viewer,
    options.warn ?? (() => {}),
  );
}

// A connector that reaches nothing: every connection answers UNREACHABLE. The
// default of specs that do not use MCP.
export const noMcpConnector: McpConnector = {
  connect: () => Promise.resolve({ ok: false, failure: "UNREACHABLE" }),
};
