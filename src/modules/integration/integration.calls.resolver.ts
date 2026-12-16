import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireIntegration } from "../../auth/guards";
import {
  connectedSeconds,
  isConnected,
} from "./integration.calls.presence.rules";
import { durationOf } from "./integration.calls.rules";

// Guards first; every operation is the calling app's own, with the `calls`
// scope.
export const integrationCalls: Resolvers = {
  Query: {
    integrationCall: (_, { id }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.find(caller, id);
    },
    integrationCalls: (_, { namespace, ref, first, after }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.list(caller, {
        namespace,
        ref: ref ?? null,
        first,
        after: after ?? null,
      });
    },
  },
  Mutation: {
    createIntegrationCall: (_, { input }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.create(caller, input);
    },
    joinIntegrationCall: (_, { input }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.join(
        caller,
        input.callId,
        input.iss,
        input.sub,
      );
    },
    addIntegrationCallParticipants: (_, { callId, participants }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.addParticipants(
        caller,
        callId,
        participants,
      );
    },
    removeIntegrationCallParticipants: (_, { callId, people }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.removeParticipants(
        caller,
        callId,
        people,
      );
    },
    setIntegrationCallHand: (_, { callId, person, raised }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.setHand(
        caller,
        callId,
        person,
        raised,
      );
    },
    grantIntegrationCallFloor: (_, { callId, by, to, media }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.grantFloor(
        caller,
        callId,
        by,
        to,
        media,
      );
    },
    revokeIntegrationCallFloor: (_, { callId, by, from }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.revokeFloor(
        caller,
        callId,
        by,
        from,
      );
    },
    muteIntegrationCallParticipant: (_, { callId, by, person, media }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.muteParticipant(
        caller,
        callId,
        by,
        person,
        media,
      );
    },
    endIntegrationCall: (_, { callId }, ctx) => {
      const caller = requireIntegration(ctx, "calls");
      return ctx.services.integrationCalls.end(caller, callId);
    },
  },
  IntegrationCall: {
    id: (call) => String(call._id),
    participantCount: (call) => call.participants.length,
    durationSeconds: (call) => durationOf(call),
  },
  IntegrationCallParticipant: {
    connected: (who) => isConnected(who.sessions),
    connectedSeconds: (who) => connectedSeconds(who.sessions, new Date()),
  },
};
