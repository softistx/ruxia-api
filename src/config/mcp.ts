import { lookup } from "node:dns/promises";
import { sealerFor } from "@softistx/janus";
import {
  guardedTransport,
  MCP_HEADER_PURPOSE,
  mcpConnector,
} from "../modules/mcp-servers";
import { env } from "./env";

// The authentication headers of the MCP servers are sealed with the second
// factor's keys, under their own purpose.
export const mcpHeaderSealer = sealerFor(env.TOTP_KEYS, MCP_HEADER_PURPOSE);

// Which servers may sit on a private or plain-http host.
export const mcpHostPolicy = { allowedHosts: env.MCP_ALLOWED_HOSTS };

// Every address of a host, for the connector's check after the DNS.
export const lookupAll = async (host: string): Promise<string[]> =>
  (await lookup(host, { all: true, verbatim: true })).map(
    (entry) => entry.address,
  );

// The server's connector: the guarded http transport over the real network.
export const serverMcp = mcpConnector(
  guardedTransport(mcpHostPolicy, { resolve: lookupAll, fetch }),
);
