import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { AGENT_USER } from "./calls.assistant.utils";
import { durationOf } from "./calls.rules";

// Guards first; every operation is the signed-in member's own.
export const calls: Resolvers = {
  // Read from a message its conversation's members alone are given.
  CallSummary: {
    transcript: (summary, _, ctx) =>
      ctx.services.callTranscriptLines.of(summary.callId),
  },
  Query: {
    call: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.find(id);
    },
    activeCall: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.calls.active();
    },
    callCaptions: (_, { callId, language, last }, ctx) => {
      requireMember(ctx);
      return ctx.services.callCaptions.list(
        callId,
        language ?? null,
        last ?? 30,
      );
    },
    callAssistantCandidates: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.candidates(callId);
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
    startTranscription: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.start(callId);
    },
    stopTranscription: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.stop(callId);
    },
    inviteCallAssistant: (_, { callId, personaId, replace }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.invite(
        callId,
        personaId,
        replace ?? false,
      );
    },
    dismissCallAssistant: (_, { callId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.dismiss(callId);
    },
    setCallAssistantWriting: (_, { callId, writes }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.setWriting(callId, writes);
    },
    setCallCaptions: (_, { callId, language }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.setCaptions(
        callId,
        language ?? null,
      );
    },
  },
  CallJoin: {
    agentUser: () => AGENT_USER,
  },
  Call: {
    id: (call) => String(call._id),
    assistant: (call, _, ctx) => ctx.services.callAssistant.ofCall(call),
    peer: (call, _, ctx) => ctx.services.calls.peerOf(call),
    durationSeconds: (call) => durationOf(call),
    transcribing: (call) => Boolean(call.transcriptionBy),
    transcriptionStartedBy: (call) => call.transcriptionBy ?? null,
    transcribingSince: (call) => call.transcribingSince ?? null,
    captionLanguage: (call, _, ctx) => {
      const { viewer } = requireMember(ctx);
      return call.captions?.[viewer.id] ?? null;
    },
  },
};
