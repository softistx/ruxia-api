import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../../auth/guards";

// Guards first; every operation is the signed-in member's own conversations.
export const ai: Resolvers = {
  Query: {
    aiSettings: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.aiSettings.mine();
    },
  },
  Mutation: {
    updateAiSettings: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.aiSettings.update(args);
    },
    setAutoTranslate: (_, { conversationId, on }, ctx) => {
      requireMember(ctx);
      return ctx.services.aiAssist.setAutoTranslate(conversationId, on);
    },
    catchUp: (_, { conversationId, language }, ctx) => {
      requireMember(ctx);
      return ctx.services.aiAssist.catchUp(conversationId, language);
    },
    translateMessages: (_, { conversationId, messageIds, language }, ctx) => {
      requireMember(ctx);
      return ctx.services.aiAssist.translate(
        conversationId,
        messageIds,
        language,
      );
    },
    suggestReplies: (_, { conversationId, language }, ctx) => {
      requireMember(ctx);
      return ctx.services.aiAssist.suggestReplies(conversationId, language);
    },
    rewriteDraft: (_, { conversationId, draft, tone }, ctx) => {
      requireMember(ctx);
      return ctx.services.aiAssist.rewriteDraft(conversationId, draft, tone);
    },
  },
};
