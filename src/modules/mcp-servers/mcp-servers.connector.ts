import type { AnyTool } from "@softistx/ai-core";
import {
  McpClientError,
  type McpToolsOptions,
  mcpTools,
} from "@softistx/ai-mcp/client";
import {
  type GuardCode,
  type GuardPorts,
  guardedFetch,
  type HostPolicy,
} from "./mcp-servers.address";

// Why a connection failed: what `testMcpServer` answers (`McpTestFailure`),
// less `AUTH_HEADER_UNREADABLE`, which the service decides before it connects.
export type McpFailure =
  | "UNREACHABLE"
  | "LIST_FAILED"
  | "INVALID_TOOL_DEFINITION"
  | "DUPLICATE_TOOL"
  | GuardCode;

// Where and how to connect. `include` is the allow-list by the server's own
// names (none: every tool); `prefix` goes before each name for the model.
export interface McpTarget {
  url: string;
  headers: Readonly<Record<string, string>>;
  include?: readonly string[];
  prefix: string;
}

export type McpConnection =
  | { ok: true; tools: AnyTool[]; close(): Promise<void> }
  | { ok: false; failure: McpFailure; tool?: string };

// The port to the network: connects to one server and lists its tools. It never
// throws and never returns a server's text. `createApp` defaults it to
// `serverMcp`; a spec gives its own.
export interface McpConnector {
  connect(target: McpTarget, signal: AbortSignal): Promise<McpConnection>;
}

// How the transport of a target is built, and what its guard refused.
export type McpTransportFactory = (
  target: McpTarget,
  onRefused: (code: GuardCode) => void,
) => McpToolsOptions["transport"];

// The failure a connect error stands for. A refusal the guard recorded wins
// over the SDK's wording of it; an abort is a TIMEOUT. The error's `cause` is
// never read.
export function failureOf(
  error: unknown,
  refused: GuardCode | undefined,
  signal: AbortSignal,
): { failure: McpFailure; tool?: string } {
  if (refused !== undefined) return { failure: refused };
  if (signal.aborted) return { failure: "TIMEOUT" };
  if (!(error instanceof McpClientError)) return { failure: "UNREACHABLE" };
  const tool = error.tool === undefined ? {} : { tool: error.tool };
  switch (error.code) {
    case "INVALID_TOOL_DEFINITION":
    case "DUPLICATE_TOOL":
      return { failure: error.code, ...tool };
    case "MCP_LIST_FAILED":
    case "UNKNOWN_TOOL":
      return { failure: "LIST_FAILED", ...tool };
    default:
      return { failure: "UNREACHABLE" };
  }
}

// The connector over `@softistx/ai-mcp`, for a transport the factory builds.
export const mcpConnector = (
  transportOf: McpTransportFactory,
): McpConnector => ({
  async connect(target, signal) {
    let refused: GuardCode | undefined;
    try {
      const handle = await mcpTools({
        transport: transportOf(target, (code) => {
          refused = code;
        }),
        ...(target.include !== undefined && { include: target.include }),
        prefix: target.prefix,
        clientInfo: { name: "ruxia", version: "1" },
        signal,
      });
      return { ok: true, tools: handle.tools, close: handle.close };
    } catch (error) {
      return { ok: false, ...failureOf(error, refused, signal) };
    }
  },
});

// The http transport of a target, every request of its session going through
// the SSRF guard (`guardedFetch`): https only, the addresses checked after the
// DNS, no redirect, a capped body.
export const guardedTransport =
  (
    policy: HostPolicy,
    ports: Omit<GuardPorts, "onRefused">,
  ): McpTransportFactory =>
  (target, onRefused) => ({
    type: "http",
    url: target.url,
    headers: { ...target.headers },
    fetch: guardedFetch(policy, { ...ports, onRefused }),
  });
