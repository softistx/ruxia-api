import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { durationOf } from "./calls.rules";

// Guards first; every operation is the signed-in member's own.
export const calls: Resolvers = {
  Query: {
    call: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.find(id);
    },
    activeCall: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.active();
    },
    calls: (_, { first, after }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.history({ first, after: after ?? null });
    },
  },
  Mutation: {
    startCall: (_, { memberId, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.start(memberId, kind);
    },
    answerCall: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.answer(callId);
    },
    declineCall: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.decline(callId);
    },
    endCall: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.end(callId);
    },
    callToken: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.token(callId);
    },
    startScreenShare: (_, { callId, replace }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.startShare(callId, replace ?? false);
    },
    stopScreenShare: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.stopShare(callId);
    },
  },
  Call: {
    id: (call) => String(call._id),
    peer: (call, _, ctx) => ctx.services.calls.peerOf(call),
    durationSeconds: (call) => durationOf(call),
  },
};
