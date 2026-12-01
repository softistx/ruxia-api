import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin, requireMember, viewerIsAdmin } from "../../auth/guards";

// Guards first. The reads are a member's (enabled servers only); the writes,
// the test and `includeDisabled` are the administrator's. The address and the
// header's name are an administrator's to see; the header's value is in no
// type.
export const mcpServers: Resolvers = {
  Query: {
    mcpServers: (_, { includeDisabled }, ctx) => {
      if (includeDisabled === true) requireAdmin(ctx);
      else requireMember(ctx);
      return ctx.services.mcpServers.list(includeDisabled === true);
    },
    mcpServer: (_, { id }, ctx) => {
      const { role } = requireMember(ctx);
      return ctx.services.mcpServers.find(id, role === "admin");
    },
  },
  Mutation: {
    createMcpServer: (_, { input }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.mcpServers.create(input);
    },
    updateMcpServer: (_, { id, input }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.mcpServers.update(id, input);
    },
    setMcpServerEnabled: (_, { id, enabled }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.mcpServers.setEnabled(id, enabled);
    },
    deleteMcpServer: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.mcpServers.delete(id);
    },
    testMcpServer: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.mcpServers.test(id);
    },
  },
  McpServer: {
    id: (server) => String(server._id),
    url: (server, _, ctx) => (viewerIsAdmin(ctx) ? server.url : null),
    authHeaderName: (server, _, ctx) =>
      viewerIsAdmin(ctx) ? (server.authHeader?.name ?? null) : null,
    hasAuthHeader: (server) => server.authHeader !== null,
  },
};
