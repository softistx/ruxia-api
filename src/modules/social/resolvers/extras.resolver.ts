import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../../auth/guards";

// Guards first; ephemeral timers, view-once opens, polls, scheduled messages
// and the global search, all of the signed-in member.
export const extras: Resolvers = {
  DirectMessage: {
    poll: (message, _, ctx) =>
      message.kind === "POLL" && !message.deleted
        ? ctx.services.polls.ofMessage(message.id)
        : null,
  },
  Query: {
    scheduledMessages: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.scheduled.list();
    },
    search: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.globalSearch.search(args);
    },
  },
  Mutation: {
    setDirectEphemeral: (_, { conversationId, timer }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.setEphemeral(conversationId, timer);
    },
    setGroupEphemeral: (_, { groupId, timer }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.setEphemeral(groupId, timer);
    },
    openDirectViewOnce: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.direct.openViewOnce(id);
    },
    openGroupViewOnce: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.openViewOnce(id);
    },
    createPoll: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.polls.create(args);
    },
    votePoll: (_, { messageId, optionIds }, ctx) => {
      requireMember(ctx);
      return ctx.services.polls.vote(messageId, optionIds);
    },
    closePoll: (_, { messageId }, ctx) => {
      requireMember(ctx);
      return ctx.services.polls.close(messageId);
    },
    scheduleMessage: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.scheduled.schedule(args);
    },
    cancelScheduledMessage: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.scheduled.cancel(id);
    },
  },
};
