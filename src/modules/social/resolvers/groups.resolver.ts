import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember, requireSuperAdmin } from "../../../auth/guards";
import type { GroupView } from "../groups.utils";

// Guards first; every operation is the signed-in member's own groups. A group
// view holds ids only: its members, personas and last message are read by
// their own field, so a list of groups costs three reads, not one per row.
export const groups: Resolvers = {
  Group: {
    members: (group: GroupView, _, ctx) =>
      ctx.services.groups.members(group.id),
    personas: (group: GroupView, _, ctx) =>
      ctx.services.groupPersonas.list(group.id),
    lastMessage: async (group: GroupView, _, ctx) => {
      if (group.lastMessageId === null) return null;
      const last = await ctx.services.groupMessages.lastOf([
        group.lastMessageId,
      ]);
      return last.get(group.lastMessageId) ?? null;
    },
  },
  Query: {
    groups: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.list();
    },
    group: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.get(id);
    },
    groupMessages: (_, { groupId, first, before }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.messages(groupId, first, before);
    },
    groupThread: (_, { rootId }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.thread(rootId);
    },
    groupPinned: (_, { groupId }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.pinned(groupId);
    },
    groupMemory: (_, { groupId, personaId }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.memory(groupId, personaId);
    },
    groupInvitePreview: (_, { token }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.invitePreview(token);
    },
  },
  Mutation: {
    createGroup: (_, args, ctx) => {
      // An 18+ group is the super admin's alone, refused as if it were not there.
      if (args.adultsOnly === true) requireSuperAdmin(ctx);
      requireMember(ctx);
      return ctx.services.groups.create(args);
    },
    updateGroup: (_, { id, ...input }, ctx) => {
      if (input.adultsOnly === true) requireSuperAdmin(ctx);
      requireMember(ctx);
      return ctx.services.groups.update(id, input);
    },
    addGroupMembers: (_, { id, memberIds }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.addMembers(id, memberIds);
    },
    removeGroupMember: (_, { id, memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.removeMember(id, memberId);
    },
    setGroupMemberRole: (_, { id, memberId, role }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.setRole(id, memberId, role);
    },
    leaveGroup: async (_, { id }, ctx) => {
      requireMember(ctx);
      await ctx.services.groups.leave(id);
      return true;
    },
    createGroupInvite: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.createInvite(id);
    },
    revokeGroupInvites: async (_, { id }, ctx) => {
      requireMember(ctx);
      await ctx.services.groups.revokeInvites(id);
      return true;
    },
    joinGroup: (_, { token }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.join(token);
    },
    sendGroupMessage: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.send(args);
    },
    sendGroupVoice: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.sendVoice(args);
    },
    editGroupMessage: (_, { id, body }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.edit(id, body);
    },
    deleteGroupMessage: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.remove(id);
    },
    reactToGroupMessage: (_, { id, emoji }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.react(id, emoji ?? null);
    },
    pinGroupMessage: (_, { id, pinned }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.pin(id, pinned);
    },
    markGroupRead: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.markRead(id);
    },
    muteGroup: (_, { id, muted }, ctx) => {
      requireMember(ctx);
      return ctx.services.groups.mute(id, muted);
    },
    setGroupTyping: (_, { groupId, on }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupMessages.typing(groupId, on);
    },
    addGroupPersona: (_, { groupId, personaId, respondsToAll }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.add(
        groupId,
        personaId,
        respondsToAll ?? false,
      );
    },
    removeGroupPersona: (_, { groupId, personaId }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.remove(groupId, personaId);
    },
    setGroupPersonaRespondsToAll: (
      _,
      { groupId, personaId, respondsToAll },
      ctx,
    ) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.setRespondsToAll(
        groupId,
        personaId,
        respondsToAll,
      );
    },
    addGroupMemory: (_, { groupId, personaId, text }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.addMemory(groupId, personaId, text);
    },
    removeGroupMemory: (_, { groupId, personaId, id }, ctx) => {
      requireMember(ctx);
      return ctx.services.groupPersonas.removeMemory(groupId, personaId, id);
    },
  },
};
