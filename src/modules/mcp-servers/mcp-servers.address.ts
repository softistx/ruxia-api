import { BlockList, isIP } from "node:net";
import { HEADERS_MS, MAX_RESPONSE_BYTES } from "./mcp-servers.limits";

// Where a server may be: the exact hostnames the operator allows to be private
// or plain http (`MCP_ALLOWED_HOSTS`).
export interface HostPolicy {
  allowedHosts: readonly string[];
}

// Ranges no MCP server may sit in unless its host is allow-listed: loopback,
// private, link-local, shared (Tailscale 100.64/10), documentation, multicast
// and reserved addresses.
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 96],
  ["2002::", 16],
  ["2001::", 32],
  ["64:ff9b:1::", 48],
  ["fec0::", 10],
  ["::ffff:0:0:0", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["100::", 64],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

// The IPv4 address an IPv6 one embeds (`::ffff:a.b.c.d`, `64:ff9b::a.b.c.d`),
// as dotted text, or undefined.
function embeddedV4(address: string): string | undefined {
  const text = address.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1] !== undefined) return dotted[1];
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(
    text,
  );
  if (hex?.[1] === undefined || hex[2] === undefined) return undefined;
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

// Whether an IP literal is in a range no server may use. Not an IP: false.
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  if (version === 4) return blocked.check(address, "ipv4");
  const v4 = embeddedV4(address);
  if (v4 !== undefined) return blocked.check(v4, "ipv4");
  return blocked.check(address, "ipv6");
}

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
  const reader = response.body.getReader();
  let seen = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(stream) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          stream.close();
          return;
        }
        seen += value.byteLength;
        if (seen > MAX_RESPONSE_BYTES) {
          ports.onRefused("RESPONSE_TOO_LARGE");
          release();
          request.abort();
          stream.error(new McpGuardError("RESPONSE_TOO_LARGE"));
          return;
        }
        stream.enqueue(value);
      } catch (error) {
        release();
        stream.error(error);
      }
    },
    cancel(reason) {
      release();
      const done = reader.cancel(reason).catch(() => undefined);
      request.abort(reason);
      return done;
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
