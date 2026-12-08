import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  requireAdmin,
  requireMember,
  requireSuperAdmin,
} from "../../../auth/guards";
import type { CercleChannelView, CercleView } from "../cercles.utils";

// Guards first; every operation is the signed-in member's own Cercles, or the
// administrators' queue. A Cercle view holds ids only: its channels and
// members are read by their own field.
export const cercles: Resolvers = {
  Cercle: {
    channels: (cercle: CercleView, _, ctx) =>
      ctx.services.cercles.channels(cercle.id),
    members: (cercle: CercleView, _, ctx) =>
      ctx.services.cercles.members(cercle.id),
  },
  CercleChannel: {
    personas: (channel: CercleChannelView, _, ctx) =>
      ctx.services.groupPersonas.list(channel.id),
    lastMessage: async (channel: CercleChannelView, _, ctx) => {
      if (channel.lastMessageId === null) return null;
      const last = await ctx.services.groupMessages.lastOf([
        channel.lastMessageId,
      ]);
      return last.get(channel.lastMessageId) ?? null;
    },
  },
  Query: {
    cercles: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.list();
    },
    cercle: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.get(id);
    },
    exploreCercles: (_, { search, first, after }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.explore(search, first, after);
    },
    cercleInvitePreview: (_, { token }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.invitePreview(token);
    },
    moderationReports: (_, { status, first, after }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.reports.list(status, first, after);
    },
  },
  Mutation: {
    createCercle: (_, args, ctx) => {
      if (args.adultsOnly === true) requireSuperAdmin(ctx);
      requireMember(ctx);
      return ctx.services.cercles.create(args);
    },
    updateCercle: (_, { id, ...input }, ctx) => {
      if (input.adultsOnly === true) requireSuperAdmin(ctx);
      requireMember(ctx);
      return ctx.services.cercles.update(id, input);
    },
    joinCercle: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.join(id);
    },
    joinCercleByInvite: (_, { token }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.joinByInvite(token);
    },
    leaveCercle: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.leave(id);
    },
    kickCercleMember: (_, { id, memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.kick(id, memberId);
    },
    setCercleMemberRole: (_, { id, memberId, role }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.setRole(
        id,
        memberId,
        role === "MODERATOR" ? "MODERATOR" : "MEMBER",
      );
    },
    createCercleInvite: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.createInvite(id);
    },
    revokeCercleInvites: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.revokeInvites(id);
    },
    createCercleChannel: (_, { cercleId, ...input }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.createChannel(cercleId, input);
    },
    updateCercleChannel: (_, { id, ...input }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.updateChannel(id, input);
    },
    deleteCercleChannel: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.deleteChannel(id);
    },
    markCercleChannelRead: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.markChannelRead(id);
    },
    muteCercleChannel: (_, { id, muted }, ctx) => {
      requireMember(ctx);
      return ctx.services.cercles.muteChannel(id, muted);
    },
    reportMessage: (_, { messageId, reason, note }, ctx) => {
      requireMember(ctx);
      return ctx.services.reports.reportMessage(messageId, { reason, note });
    },
    reportMember: (_, { memberId, cercleId, reason, note }, ctx) => {
      requireMember(ctx);
      return ctx.services.reports.reportMember(memberId, cercleId, {
        reason,
        note,
      });
    },
    reportCercle: (_, { cercleId, reason, note }, ctx) => {
      requireMember(ctx);
      return ctx.services.reports.reportCercle(cercleId, { reason, note });
    },
    decideReport: (_, { id, decision, note }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.reports.decide(id, decision, note);
    },
    closeCercle: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.cercles.close(id);
    },
  },
};
