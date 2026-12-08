import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin, requireMember } from "../../auth/guards";

// Guards first. Members read the enabled models; the disabled ones, and the
// switch, are the administrators'.
const usageValues = {
  COMPANION: "companion",
  ASSISTANT: "assistant",
  BOTH: "both",
} as const;

export const models: Resolvers = {
  Query: {
    models: (_, { includeDisabled, usage }, ctx) => {
      if (includeDisabled === true) requireAdmin(ctx);
      else requireMember(ctx);
      return ctx.services.models.list({
        includeDisabled: includeDisabled === true,
        usage:
          usage === undefined || usage === null ? null : usageValues[usage],
      });
    },
  },
  Mutation: {
    setModelEnabled: (_, { id, enabled }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.models.setEnabled(id, enabled);
    },
    setModelLabel: (_, { id, label }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.models.setLabel(id, label);
    },
    updateModelSamplers: (_, { id, input }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.models.updateSamplers(id, input);
    },
    setModelUsage: (_, { id, usage }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.models.setUsage(id, usageValues[usage]);
    },
    setModelUnfiltered: (_, { id, unfiltered }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.models.setUnfiltered(id, unfiltered);
    },
  },
};
