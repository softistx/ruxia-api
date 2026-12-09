import { isIP } from "node:net";
import { isBlockedAddress } from "../../shared/addresses";
import { cappedStream } from "../../shared/streams";
import { HEADERS_MS, MAX_RESPONSE_BYTES } from "./mcp-servers.limits";

// Where a server may be: the exact hostnames the operator allows to be private
// or plain http (`MCP_ALLOWED_HOSTS`).
export interface HostPolicy {
  allowedHosts: readonly string[];
}

export { isBlockedAddress };

// A URL the client may use: https (http only for an allow-listed host), no user
// name or password, a host, and no blocked IP literal unless allow-listed.
export function checkUrl(
  raw: string,
  policy: HostPolicy,
): { ok: true; url: URL; allowed: boolean } | { ok: false } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const allowed = policy.allowedHosts.includes(host);
  const scheme =
    url.protocol === "https:" || (allowed && url.protocol === "http:");
  if (!scheme || host === "" || url.username !== "" || url.password !== "") {
    return { ok: false };
  }
  if (!allowed && isBlockedAddress(host)) return { ok: false };
  return { ok: true, url, allowed };
}

// Why a request was refused, for the test's answer.
export type GuardCode =
  | "ADDRESS_REFUSED"
  | "REDIRECT_REFUSED"
  | "RESPONSE_TOO_LARGE"
  | "TIMEOUT";

export class McpGuardError extends Error {
  constructor(readonly code: GuardCode) {
    super(code);
    this.name = "McpGuardError";
  }
}

export interface GuardPorts {
  // Every address of a host (the DNS), as text.
  resolve(host: string): Promise<readonly string[]>;
  fetch: typeof fetch;
  // Records the reason of a refusal (the SDK wraps errors).
  onRefused(code: GuardCode): void;
}

// A `fetch` for the MCP transport that refuses private addresses (the URL and
// every address its host resolves to), redirects, slow headers and bodies
// past 4 MiB. The window between this resolution and the connection's own is
// accepted and documented (README).
export function guardedFetch(policy: HostPolicy, ports: GuardPorts) {
  const refuse = (code: GuardCode): never => {
    ports.onRefused(code);
    throw new McpGuardError(code);
  };
  return async (input: string | URL | Request, init?: RequestInit) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const checked = checkUrl(raw, policy);
    if (!checked.ok) return refuse("ADDRESS_REFUSED");
    const host = checked.url.hostname.replace(/^\[|\]$/g, "");
    if (!checked.allowed && isIP(host) === 0) {
      const addresses = await ports.resolve(host);
      if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
        return refuse("ADDRESS_REFUSED");
      }
    }
    return limited(ports, init, input, refuse);
  };
}

async function limited(
  ports: GuardPorts,
  init: RequestInit | undefined,
  input: string | URL | Request,
  refuse: (code: GuardCode) => never,
): Promise<Response> {
  const controller = new AbortController();
  const outer = init?.signal;
  const relay = () => controller.abort(outer?.reason);
  const release = () => outer?.removeEventListener("abort", relay);
  if (outer?.aborted) relay();
  else outer?.addEventListener("abort", relay, { once: true });
  const timer = setTimeout(() => controller.abort("headers"), HEADERS_MS);
  let response: Response;
  try {
    response = await ports.fetch(input, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (error) {
    release();
    if (controller.signal.reason === "headers") return refuse("TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (response.status >= 300 && response.status < 400) {
    release();
    await response.body?.cancel();
    return refuse("REDIRECT_REFUSED");
  }
  // The caller's abort keeps reaching the request for the whole body: the
  // SDK ends its streams only by aborting its signal, and the body has no
  // idle timer (a server's event stream may stay quiet), so closing the
  // connection is what drops the socket.
  return capped(response, ports, controller, release);
}

// The response with its body counted: past 4 MiB the stream errors and the
// request is aborted. `release` runs once the body is over.
function capped(
  response: Response,
  ports: GuardPorts,
  request: AbortController,
  release: () => void,
): Response {
  if (response.body === null) {
    release();
    return response;
  }
  const body = cappedStream(response.body, {
    limit: MAX_RESPONSE_BYTES,
    tooLarge: () => {
      ports.onRefused("RESPONSE_TOO_LARGE");
      request.abort();
      return new McpGuardError("RESPONSE_TOO_LARGE");
    },
    onEnd: release,
    onCancel: (reason) => request.abort(reason),
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
