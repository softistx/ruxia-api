import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin, requireMember, requireViewer } from "../../auth/guards";

// Guards first. The management is the administrators'; the preview and the
// acceptance are anonymous (the service counts them by address).
export const invitations: Resolvers = {
  Query: {
    invitations: (_, args, ctx) => {
      requireAdmin(ctx);
      return ctx.services.invitations.list(args);
    },
    myInvitations: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.memberInvitations.mine();
    },
    invitationPreview: (_, { token }, ctx) =>
      ctx.services.invitations.preview(token),
  },
  Mutation: {
    inviteMember: (_, { email, role }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.invitations.invite(email, role);
    },
    inviteFriend: (_, { email }, ctx) => {
      requireMember(ctx);
      return ctx.services.memberInvitations.invite(email);
    },
    revokeMyInvitation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.memberInvitations.revoke(id);
    },
    revokeInvitation: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.invitations.revoke(id);
    },
    acceptInvitation: (_, { token, name }, ctx) => {
      requireViewer(ctx);
      return ctx.services.invitations.accept(token, name);
    },
  },
};
