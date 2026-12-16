import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin, requireIntegration } from "../../auth/guards";
import { recordScope } from "./integration.utils";

// Guards first. The caller query is the integration's own (a service key and
// nothing else); the rest is the administrators'.
export const integration: Resolvers = {
  Query: {
    integrationCaller: (_, { namespace }, ctx) => {
      const caller = requireIntegration(ctx);
      return {
        ...caller,
        namespace:
          namespace === undefined || namespace === null
            ? null
            : recordScope(caller, namespace).namespace,
      };
    },
    integrationApps: (_, __, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.listApps();
    },
    integrationKeys: (_, { appId }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.listKeys(appId);
    },
  },
  Mutation: {
    createIntegrationApp: (_, { name, scopes }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.createApp(name, scopes);
    },
    setIntegrationAppStatus: (_, { id, status }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.setStatus(id, status);
    },
    setIntegrationAppMessageRetention: (_, { id, days }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.setMessageRetention(id, days ?? null);
    },
    setIntegrationAppClavixClient: (_, { id, clientId }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.setClavixClient(id, clientId ?? null);
    },
    createIntegrationKey: async (_, { appId, scopes }, ctx) => {
      requireAdmin(ctx);
      const made = await ctx.services.integrations.createKey(appId, scopes);
      return { key: made.key, integrationKey: made.record };
    },
    revokeIntegrationKey: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrations.revokeKey(id);
    },
  },
  IntegrationApp: { id: (app) => String(app._id) },
  IntegrationKey: { id: (key) => String(key._id) },
};
