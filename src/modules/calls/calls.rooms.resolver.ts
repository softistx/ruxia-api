import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { AGENT_USER } from "./calls.assistant.utils";
import { ROOM_MAX, roomDurationOf } from "./calls.rooms.rules";

// Guards first; the service checks the viewer is in the conversation.
export const callRooms: Resolvers = {
  Query: {
    roomAssistantCandidates: (_, { roomId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.roomCandidates(roomId);
    },
    conversationCalls: (_, { conversationId, first, after }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.history(conversationId, {
        first,
        after: after ?? null,
      });
    },
  },
  Mutation: {
    startCallRoom: (_, { conversationId, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.start(conversationId, kind);
    },
    joinCallRoom: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.join(id);
    },
    leaveCallRoom: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.leave(id);
    },
    pingCallRoom: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.ping(id);
    },
    muteCallRoomParticipant: (_, { id, memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.mute(id, memberId);
    },
    removeCallRoomParticipant: (_, { id, memberId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.remove(id, memberId);
    },
    endCallRoom: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.end(id);
    },
    startRoomScreenShare: (_, { roomId, replace }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.startShare(roomId, replace ?? false);
    },
    stopRoomScreenShare: (_, { roomId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callRooms.stopShare(roomId);
    },
    startRoomTranscription: (_, { roomId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.startRoom(roomId);
    },
    stopRoomTranscription: (_, { roomId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.stopRoom(roomId);
    },
    inviteRoomAssistant: (_, { roomId, personaId, replace }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.inviteRoom(
        roomId,
        personaId,
        replace ?? false,
      );
    },
    dismissRoomAssistant: (_, { roomId }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.dismissRoom(roomId);
    },
    setRoomAssistantWriting: (_, { roomId, writes }, ctx) => {
      requireMember(ctx);
      return ctx.services.callAssistant.setRoomWriting(roomId, writes);
    },
    setRoomCaptions: (_, { roomId, language }, ctx) => {
      requireMember(ctx);
      return ctx.services.callTranscription.setRoomCaptions(
        roomId,
        language ?? null,
      );
    },
  },
  // Groups are only answered to their members.
  Group: {
    callRoom: (group, _, ctx) => ctx.services.callRooms.shownIn(group.id),
  },
  CallRoomJoin: {
    agentUser: () => AGENT_USER,
  },
  CallRoom: {
    assistant: (room, _, ctx) => ctx.services.callAssistant.ofRoom(room),
    id: (room) => String(room._id),
    participants: (room, _, ctx) => ctx.services.callRooms.participantsOf(room),
    participantCount: (room) => room.present.length,
    maxParticipants: () => ROOM_MAX,
    canModerate: (room, _, ctx) => ctx.services.callRooms.canModerate(room),
    durationSeconds: (room) => roomDurationOf(room),
    transcribing: (room) => Boolean(room.transcriptionBy),
    transcriptionStartedBy: (room) => room.transcriptionBy ?? null,
    transcribingSince: (room) => room.transcribingSince ?? null,
    captionLanguage: (room, _, ctx) => {
      const { viewer } = requireMember(ctx);
      return room.captions?.[viewer.id] ?? null;
    },
  },
};
