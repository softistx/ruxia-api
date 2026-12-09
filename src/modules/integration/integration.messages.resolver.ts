import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireIntegration } from "../../auth/guards";

// Guards first; every operation is the calling app's own, with the `messages`
// scope.
export const integrationMessages: Resolvers = {
  Query: {
    integrationConversation: (_, { id }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.find(caller, id);
    },
    integrationConversations: (_, args, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.list(caller, {
        namespace: args.namespace,
        ref: args.ref ?? null,
        participant: args.participant ?? null,
        first: args.first,
        after: args.after ?? null,
      });
    },
    integrationMessages: (_, { conversationId, first, after }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.thread(caller, conversationId, {
        first,
        after: after ?? null,
      });
    },
  },
  Mutation: {
    createIntegrationConversation: (_, { input }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.create(caller, input);
    },
    addIntegrationParticipants: (_, { conversationId, participants }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.addParticipants(
        caller,
        conversationId,
        participants,
      );
    },
    removeIntegrationParticipant: (_, { conversationId, participant }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.removeParticipant(
        caller,
        conversationId,
        participant,
      );
    },
    postIntegrationMessage: (_, { input }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.post(caller, input);
    },
    markIntegrationRead: (_, { conversationId, participant, upTo }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.markRead(
        caller,
        conversationId,
        participant,
        upTo,
      );
    },
    closeIntegrationConversation: (_, { conversationId }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.close(caller, conversationId);
    },
    deleteIntegrationConversation: (_, { conversationId }, ctx) => {
      const caller = requireIntegration(ctx, "messages");
      return ctx.services.integrationMessages.delete(caller, conversationId);
    },
  },
  IntegrationConversation: {
    id: (conversation) => String(conversation._id),
    participants: (conversation, _, ctx) =>
      ctx.services.integrationMessages.participantsOf(conversation),
  },
  IntegrationMessage: {
    id: (message) => String(message._id),
  },
};
