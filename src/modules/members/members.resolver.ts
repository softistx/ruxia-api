import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  requireAdmin,
  requireMember,
  requireSuperAdmin,
} from "../../auth/guards";
import { fail } from "../../shared/errors";
import { displayName, pictureVersionOf, settingsView } from "./members.utils";

// Guards first. A member is read by an administrator; the settings are the
// signed-in member's own.
export const members: Resolvers = {
  Query: {
    members: (_, args, ctx) => {
      requireAdmin(ctx);
      return ctx.services.members.list(args);
    },
    member: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.members.find(id);
    },
  },
  Mutation: {
    setMemberRole: (_, { id, role }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.members.setRole(id, role);
    },
    disableMember: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.members.disable(id);
    },
    enableMember: (_, { id }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.members.enable(id);
    },
    confirmAdult: async (_, __, ctx) => {
      requireSuperAdmin(ctx);
      return settingsView(await ctx.services.members.confirmAdult());
    },
    updateMemberSettings: async (_, { input }, ctx) => {
      requireMember(ctx);
      return settingsView(await ctx.services.members.updateSettings(input));
    },
  },
  Member: {
    id: (member) => member._id,
    role: async (member, _, ctx) => {
      const role = await ctx.services.members.roleOf(member);
      if (role === null) throw fail("auth.errors.forbidden", { status: 403 });
      return role;
    },
    locale: (member) => (member.locale === "en" ? "EN" : "FR"),
    name: async (member, _, ctx) =>
      displayName(
        await ctx.services.members.profileOf(member._id),
        member.email,
      ),
    givenName: async (member, _, ctx) =>
      (await ctx.services.members.profileOf(member._id))?.givenName ?? null,
    familyName: async (member, _, ctx) =>
      (await ctx.services.members.profileOf(member._id))?.familyName ?? null,
    pictureUrl: async (member, _, ctx) =>
      (await ctx.services.members.profileOf(member._id))?.picture ?? null,
    pictureVersion: async (member, _, ctx) =>
      pictureVersionOf(
        (await ctx.services.members.profileOf(member._id))?.picture ?? null,
      ),
  },
  Viewer: {
    name: (_, __, ctx) => ctx.services.members.nameOfViewer(),
    pictureUrl: (_, __, ctx) => ctx.services.members.pictureOfViewer(),
    pictureVersion: async (_, __, ctx) =>
      pictureVersionOf(await ctx.services.members.pictureOfViewer()),
    settings: async (_, __, ctx) => {
      requireMember(ctx);
      return settingsView(await ctx.services.members.mine());
    },
  },
};
