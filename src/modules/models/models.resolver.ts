import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  requireAdmin,
  requireMember,
  requireSuperAdmin,
  viewerIsSuperAdmin,
} from "../../auth/guards";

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
      // The companion-only models are the super admin's: anyone else lists
      // the assistants' (and the shared ones), and asking for the companions'
      // is refused as if there were none.
      if (usage === "COMPANION") requireSuperAdmin(ctx);
      return ctx.services.models.list({
        includeDisabled: includeDisabled === true,
        usage:
          usage === undefined || usage === null
            ? viewerIsSuperAdmin(ctx)
              ? null
              : "assistant"
            : usageValues[usage],
      });
    },
  },
  // What marks a model for companions or adult content shows to the super admin
  // alone: the others read a model as an ordinary one.
  Model: {
    unfiltered: (model, _, ctx) => viewerIsSuperAdmin(ctx) && model.unfiltered,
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
      requireSuperAdmin(ctx);
      requireAdmin(ctx);
      return ctx.services.models.setUsage(id, usageValues[usage]);
    },
    setModelUnfiltered: (_, { id, unfiltered }, ctx) => {
      requireSuperAdmin(ctx);
      requireAdmin(ctx);
      return ctx.services.models.setUnfiltered(id, unfiltered);
    },
  },
};
