import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin } from "../../auth/guards";

// Guards first: all of it is the administrators'. The audit entry of
// `updateAdminSettings` is written by `auditedResolvers`, as for every other
// administrator mutation.
export const admin: Resolvers = {
  Query: {
    adminSettings: (_, __, ctx) => {
      requireAdmin(ctx);
      return ctx.services.adminSettings.get();
    },
    auditLog: (_, args, ctx) => {
      requireAdmin(ctx);
      return ctx.services.audit.list(args);
    },
  },
  Mutation: {
    updateAdminSettings: (_, { input }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.adminSettings.update(input);
    },
  },
  AuditEntry: {
    id: (entry) => String(entry._id),
    createdAt: (entry) => entry.createdAt,
  },
};
