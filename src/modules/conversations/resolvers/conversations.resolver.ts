import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember, requireSuperAdmin } from "../../../auth/guards";
import { evolvesOf, shownStage } from "../../personas";
import { isUnread } from "../conversations.list.utils";
import { relationshipOf } from "../conversations.relationship.rules";
import { purgeAt } from "../conversations.rules";

// Guards first: every operation is a member's, and the services read only
// that member's conversations.
export const conversations: Resolvers = {
  Query: {
    conversations: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.search.list(args);
    },
    unreadConversationCount: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.marks.unreadCount();
    },
    conversation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.find(id);
    },
  },
  Mutation: {
    startConversation: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.start(input);
    },
    openCompanionConversation: (_, { personaId }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.conversations.open(personaId);
    },
    resetCompanionConversation: (_, { personaId, scenario }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.companion.reset(personaId, scenario);
    },
    setConversationModel: (_, { id, modelId }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.setModel(id, modelId);
    },
    setConversationProject: (_, { id, projectId }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.setProject(id, projectId ?? null);
    },
    setConversationScenario: (_, { id, scenario }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.setScenario(id, scenario ?? null);
    },
    markConversationRead: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.marks.markRead(id);
    },
    setConversationPinned: (_, { id, pinned }, ctx) => {
      requireMember(ctx);
      return ctx.services.marks.setPinned(id, pinned);
    },
    deleteConversation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.delete(id);
    },
    restoreConversation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.conversations.restore(id);
    },
    resetRelationship: (_, { conversationId }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.relationship.reset(conversationId);
    },
    exportConversation: (_, { id, format }, ctx) => {
      requireMember(ctx);
      return ctx.services.exports.export(id, format);
    },
  },
  Conversation: {
    id: (conversation) => String(conversation._id),
    personaId: (conversation) => String(conversation.personaId),
    persona: (conversation, _, ctx) =>
      ctx.services.conversations.personaOf(conversation),
    // The avatar snapshot follows the persona's seal (a mature persona the
    // viewer may not open shows its name only).
    personaSnapshot: (conversation, _, ctx) =>
      ctx.services.conversations.snapshotShown(conversation),
    activeLeafId: (conversation) =>
      conversation.activeLeafId === null
        ? null
        : String(conversation.activeLeafId),
    scenario: (conversation) => conversation.scenario ?? null,
    scenarioOverridden: (conversation) =>
      (conversation.scenario ?? null) !== null,
    unread: (conversation) => isUnread(conversation),
    relationship: async (conversation, _, ctx) => {
      const persona = await ctx.services.conversations.personaOf(conversation);
      if (persona === null || !evolvesOf(persona)) return null;
      const state = relationshipOf(conversation, persona.relationshipStart);
      return {
        stage: shownStage(state.stage),
        progress: state.score,
        changes: state.changes.map((change) => ({
          from: shownStage(change.from),
          to: shownStage(change.to),
          at: change.at,
        })),
      };
    },
    deletedAt: (conversation) => conversation.deletedAt,
    purgeAt: async (conversation, _, ctx) =>
      conversation.deletedAt === null
        ? null
        : purgeAt(
            conversation.deletedAt,
            await ctx.services.teamDefaults.restoreWindowMs(),
          ),
    messages: (conversation, args, ctx) =>
      ctx.services.messages.page(conversation, args),
  },
};
