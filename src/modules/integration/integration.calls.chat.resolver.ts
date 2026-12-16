import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireIntegration } from "../../auth/guards";

// Guards first; every operation is the calling app's own, with the `calls`
// scope.
export const integrationCallsChat: Resolvers = {
  IntegrationCallMessage: {
    id: (message) => String(message._id),
    from: (message) => message.sender,
    at: (message) => message.createdAt,
  },
  Query: {
    integrationCallMessages: (_, { callId, first, after }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCallsChat.list(caller, callId, {
        first,
        after: after ?? null,
      });
    },
  },
  Mutation: {
    sendIntegrationCallMessage: (_, { callId, from, text }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCallsChat.send(caller, callId, from, text);
    },
    deleteIntegrationCallMessage: (_, { callId, by, messageId }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCallsChat.remove(
        caller,
        callId,
        by,
        messageId,
      );
    },
  },
};
