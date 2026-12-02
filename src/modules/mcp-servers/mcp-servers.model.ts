import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { actors } from "../../shared/actors";

// A team MCP server (docs/spec.md, section 4.9), registered by the admin and
// used in the owner's own conversations through a persona that enables it. Not
// owned by a member: only an admin writes it. `slug` is immutable and unique
// among every server, a deleted one included: it prefixes the model's tool
// names (`mcp_<slug>_<tool>`). `authHeader.sealed` is the header's value sealed
// with `TOTP_KEYS` and bound to the document's id; no GraphQL type reads it.
// An empty `allowList` offers no tool and the server is not connected.
export const mcpServers = defineCollection({
  name: "mcpServers",
  schema: z.object({
    _id: id(),
    name: z.string().trim().min(1).max(80),
    slug: z.string().regex(/^[a-z][a-z0-9]{1,11}$/),
    url: z.string().max(2000),
    authHeader: z
      .object({ name: z.string().max(64), sealed: z.string().max(12000) })
      .nullable()
      .default(null),
    allowList: z.array(z.string().min(1).max(47)).max(50).default([]),
    enabled: z.boolean().default(false),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [{ key: { slug: 1 }, name: "mcp_servers_slug", unique: true }],
});

export type McpServerDocument = ReadDocumentOf<typeof mcpServers>;
