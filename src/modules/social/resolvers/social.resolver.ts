import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../../auth/guards";
import { pictureVersionOf } from "../../members/members.utils";

// Guards first; every operation is the signed-in member's own view of their
// friends, requests and blocks.
export const social: Resolvers = {
  Viewer: {
    profile: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.profiles.mine();
    },
  },
  Profile: {
    pictureVersion: (profile) => pictureVersionOf(profile.pictureUrl),
    online: async (profile, _, ctx) =>
      ctx.viewer
        ? (await ctx.services.presence.of(profile.memberId)).online
        : false,
    lastSeenAt: async (profile, _, ctx) =>
      ctx.viewer
        ? (await ctx.services.presence.of(profile.memberId)).lastSeenAt
        : null,
  },
  Query: {
    profile: (_, { handle }, ctx) => {
      requireMember(ctx);
      return ctx.services.profiles.byHandle(handle);
    },
    handleAvailable: (_, { handle }, ctx) => {
      requireMember(ctx);
      return ctx.services.profiles.available(handle);
    },
    suggestedHandle: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.profiles.suggested();
    },
    friends: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.list(args);
    },
    friendRequests: (_, { direction }, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.requests(direction);
    },
    blockedMembers: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.blocks.list();
    },
  },
  Mutation: {
    setProfile: (_, { handle, bio }, ctx) => {
      requireMember(ctx);
      return ctx.services.profiles.set(handle, bio);
    },
    requestFriend: (_, { handle }, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.request(handle);
    },
    respondToFriendRequest: (_, { id, accept }, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.respond(id, accept);
    },
    cancelFriendRequest: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.cancel(id);
    },
    removeFriend: (_, { memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.friends.remove(memberId);
    },
    blockMember: (_, { memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.blocks.block(memberId);
    },
    unblockMember: (_, { memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.blocks.unblock(memberId);
    },
    createFriendLink: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.friendLinks.create();
    },
    acceptFriendLink: (_, { token }, ctx) => {
      requireMember(ctx);
      return ctx.services.friendLinks.accept(token);
    },
  },
};
