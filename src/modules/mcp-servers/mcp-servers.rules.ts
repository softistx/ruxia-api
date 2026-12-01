import type {
  CreateMcpServerInput,
  McpAuthHeaderInput,
  UpdateMcpServerInput,
} from "../../generated/graphql/resolvers";
import type { FieldIssue } from "../../shared/errors";
import { checkUrl, type HostPolicy } from "./mcp-servers.address";

// What the model's tool names start with: `mcp_<slug>_`. No built-in tool
// starts with `mcp_`.
export const MCP_TOOL_PREFIX = "mcp_";
export const toolPrefix = (slug: string) => `${MCP_TOOL_PREFIX}${slug}_`;
export const isMcpToolName = (name: string) => name.startsWith(MCP_TOOL_PREFIX);

export const SLUG = /^[a-z][a-z0-9]{1,11}$/;
export const TOOL_NAME = /^[A-Za-z0-9_-]+$/;
// An allow-list name: 47 characters, so `mcp_` + 12 + `_` + name stays within
// the 64 a model's tool name may have.
export const MAX_TOOL_NAME = 47;

// The purpose the auth header is sealed for (a stable string: renamed, what
// was sealed no longer opens).
export const MCP_HEADER_PURPOSE = "ruxia/mcp-auth-header";

// Headers an auth header may not be: they would break the transport or the
// protocol.
const DENIED_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "accept",
  "connection",
  "transfer-encoding",
  "te",
  "upgrade",
  "cookie",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
]);

// The name an auth header takes when the input names none (the SDL default).
export const DEFAULT_HEADER_NAME = "Authorization";

const HEADER_NAME = /^[A-Za-z0-9-]+$/;
const FORBIDDEN_VALUE = /[\r\n\0]/;

const invalid = (path: string): FieldIssue => ({
  path,
  code: "validation.errors.invalid",
});

const slugIssues = (slug: string | undefined): FieldIssue[] =>
  slug !== undefined && !SLUG.test(slug) ? [invalid("slug")] : [];

const urlIssues = (
  url: string | null | undefined,
  policy: HostPolicy,
): FieldIssue[] =>
  typeof url === "string" && !checkUrl(url, policy).ok
    ? [{ path: "url", code: "mcp-servers.errors.address-refused" }]
    : [];

const headerIssues = (
  header: McpAuthHeaderInput | null | undefined,
): FieldIssue[] => {
  if (header === null || header === undefined) return [];
  const issues: FieldIssue[] = [];
  const name = header.name ?? DEFAULT_HEADER_NAME;
  if (!HEADER_NAME.test(name)) issues.push(invalid("authHeader.name"));
  else if (DENIED_HEADERS.has(name.toLowerCase())) {
    issues.push({
      path: "authHeader.name",
      code: "mcp-servers.errors.header-not-allowed",
    });
  }
  if (header.value.trim() === "" || FORBIDDEN_VALUE.test(header.value)) {
    issues.push(invalid("authHeader.value"));
  }
  return issues;
};

// The allow-list without its repeats, in order.
export const uniqueNames = (names: readonly string[]) => [...new Set(names)];

const allowListIssues = (
  names: readonly string[] | null | undefined,
): FieldIssue[] =>
  (names ?? []).flatMap((name, index): FieldIssue[] => {
    const path = `allowList.${index}`;
    if (!TOOL_NAME.test(name)) return [invalid(path)];
    if (name.length > MAX_TOOL_NAME) {
      return [
        {
          path,
          code: "validation.errors.too-long",
          params: { max: MAX_TOOL_NAME },
        },
      ];
    }
    return [];
  });

export const createIssues = (
  input: CreateMcpServerInput,
  policy: HostPolicy,
): FieldIssue[] => [
  ...slugIssues(input.slug),
  ...urlIssues(input.url, policy),
  ...headerIssues(input.authHeader),
  ...allowListIssues(input.allowList),
];

export const updateIssues = (
  input: UpdateMcpServerInput,
  policy: HostPolicy,
): FieldIssue[] => [
  ...(input.name === null ||
  (typeof input.name === "string" && input.name.trim() === "")
    ? [{ path: "name", code: "validation.errors.required" } as FieldIssue]
    : []),
  ...(input.url === null
    ? [{ path: "url", code: "validation.errors.required" } as FieldIssue]
    : urlIssues(input.url, policy)),
  ...headerIssues(input.authHeader),
  ...(input.clearAuthHeader === true && input.authHeader
    ? [invalid("clearAuthHeader")]
    : []),
  ...allowListIssues(input.allowList),
];
