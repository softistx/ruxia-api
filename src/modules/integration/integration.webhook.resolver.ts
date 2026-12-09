import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin } from "../../auth/guards";

// Guards first: the webhooks are the administrators'.
export const integrationWebhooks: Resolvers = {
  Query: {
    integrationWebhookDeliveries: (_, { appId, first }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrationWebhooks.history(appId, first);
    },
  },
  Mutation: {
    setIntegrationAppWebhook: (_, { id, url }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrationWebhooks.set(id, url ?? null);
    },
    rotateIntegrationWebhookSecret: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrationWebhooks.rotate(id);
    },
    sendIntegrationTestWebhook: (_, { appId }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.integrationWebhooks.test(appId);
    },
  },
  IntegrationApp: {
    webhookActive: (app) =>
      app.webhookUrl !== null &&
      app.webhookDisabledAt === null &&
      app.status === "active",
  },
  IntegrationWebhookDelivery: { id: (delivery) => String(delivery._id) },
};
