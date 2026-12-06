import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";

// Guards first; every operation is the signed-in member's own notices.
export const notifications: Resolvers = {
  Query: {
    notices: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.notices(args);
    },
    notificationPreferences: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.preferences();
    },
  },
  Mutation: {
    markNoticesRead: (_, { ids }, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.markRead(ids);
    },
    markNoticesSeen: (_, { upTo }, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.markSeen(upTo);
    },
    subscribePush: (_, { subscription }, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.subscribePush({
        endpoint: subscription.endpoint,
        expirationTime: subscription.expirationTime ?? null,
        keys: {
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
        userAgent: subscription.userAgent ?? undefined,
      });
    },
    unsubscribePush: (_, { endpoint }, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.unsubscribePush(endpoint);
    },
    updateNotificationPreferences: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.notifications.updatePreferences(args);
    },
  },
};
