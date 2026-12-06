import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../../auth/guards";

// Guards first; every operation is the signed-in member's own conversations.
export const direct: Resolvers = {
  Query: {
    directConversations: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.list();
    },
    directConversation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.get(id);
    },
    directMessages: (_, { conversationId, first, before }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.messages(conversationId, first, before);
    },
    directPinned: (_, { conversationId }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.pinned(conversationId);
    },
    friendsPresence: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.presence.ofFriends();
    },
    presenceSettings: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.presence.mine();
    },
  },
  Mutation: {
    openDirectConversation: (_, { memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.open(memberId);
    },
    sendDirectMessage: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.send(args);
    },
    sendDirectVoice: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.sendVoice(args);
    },
    editDirectMessage: (_, { id, body }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.edit(id, body);
    },
    deleteDirectMessage: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.remove(id);
    },
    reactToDirectMessage: (_, { id, emoji }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.react(id, emoji ?? null);
    },
    pinDirectMessage: (_, { id, pinned }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.pin(id, pinned);
    },
    markDirectRead: (_, { conversationId }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.markRead(conversationId);
    },
    muteDirectConversation: (_, { conversationId, muted }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.mute(conversationId, muted);
    },
    setDirectTyping: (_, { conversationId, on }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.typing(conversationId, on);
    },
    updatePresenceSettings: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.presence.update(args);
    },
    setGhostMode: (_, { mode }, ctx) => {
      requireMember(ctx);
      return ctx.services.presence.setGhost(mode);
    },
  },
};
