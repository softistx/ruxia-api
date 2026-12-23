import type { AppMongo } from "../../config/db";
import type { RelayAdmin } from "../integration";
import type { NoticePort } from "../notifications";
import type { DirectEvents } from "../social/direct.events";
import { participantOf } from "../voice/voice.rules";
import type { CallTranscriber } from "../voice/voice.wavix";
import { assistantFieldNames, assistantUnset } from "./calls.assistant.utils";
import type { CallRoomDocument, RoomEndReason } from "./calls.rooms.model";
import type { CallSummaryQueue } from "./calls.summary.worker";
import {
  stopTranscriber,
  transcriptionUnset,
} from "./calls.transcription.utils";

export type RoomChange =
  | "started"
  | "joined"
  | "left"
  | "muted"
  | "removed"
  | "room-ended"
  | "share"
  | "transcription"
  | "assistant";

// The calls of one group or channel, or of all the channels of a Cercle.
export type RoomScope = { conversationId: string } | { cercleId: string };

export interface RoomPorts {
  mongo: Pick<AppMongo, "db">;
  events: DirectEvents;
  notices: NoticePort;
  relayAdmin: RelayAdmin;
  // Stops the transcribing agent of a room that ends.
  transcriber: Pick<CallTranscriber, "stop">;
  // Told when a transcribed room ends.
  summaries: CallSummaryQueue;
  now: () => Date;
}

// Who a conversation's room concerns: the members of the group, or of the
// Cercle for a channel, and those of them who muted it.
export async function audienceOf(
  mongo: Pick<AppMongo, "db">,
  conversationId: string,
) {
  const group = await mongo.db.groups.findById(conversationId);
  if (group) {
    return {
      members: group.members.map((m) => m.memberId),
      mutedBy: group.mutedBy,
    };
  }
  const channel = await mongo.db.cercleChannels.findById(conversationId);
  if (!channel) return { members: [], mutedBy: [] };
  const cercle = await mongo.db.cercles.findById(channel.cercleId);
  return {
    members: cercle?.members.map((m) => m.memberId) ?? [],
    mutedBy: channel.mutedBy,
  };
}

// Tells the members (all of the conversation's, or `to`) how a room moved:
// ids and the change, never more. The state is already written, so a failed
// publish is dropped.
export async function publishRoom(
  ports: Pick<RoomPorts, "mongo" | "events" | "now">,
  room: Pick<CallRoomDocument, "_id" | "conversationId">,
  change: RoomChange,
  memberId: string | null,
  to?: readonly string[],
) {
  const members =
    to ?? (await audienceOf(ports.mongo, room.conversationId)).members;
  const event = {
    type: "room" as const,
    conversationId: room.conversationId,
    callId: String(room._id),
    change,
    memberId,
    at: ports.now().toISOString(),
  };
  await Promise.allSettled(
    members.map((id) => ports.events.publish(id, event)),
  );
}

// Ends a member's relay sessions of a room (never throws).
export const closeSession = (
  ports: Pick<RoomPorts, "relayAdmin">,
  roomId: string,
  memberId: string,
) =>
  ports.relayAdmin.closeParticipant({
    room: `r-${roomId}`,
    participant: participantOf(memberId),
  });

// Ends an open room once: null when it was over already, or (`EMPTY`) when
// somebody came in meanwhile. Closes the relay sessions of those still in,
// tells the members and takes back the room's notices.
export async function endRoom(
  ports: RoomPorts,
  room: CallRoomDocument,
  reason: RoomEndReason,
  by: string | null,
): Promise<CallRoomDocument | null> {
  const done = await ports.mongo.db.callRooms.raw.findOneAndUpdate(
    {
      _id: room._id,
      state: "OPEN",
      ...(reason === "EMPTY" ? { present: { $size: 0 } } : {}),
    },
    {
      $set: {
        state: "ENDED",
        present: [],
        endReason: reason,
        endedBy: by,
        endedAt: ports.now(),
        updatedAt: ports.now(),
      },
      $unset: {
        sharerId: "",
        sharingSince: "",
        ...transcriptionUnset,
        ...assistantUnset,
      },
    },
    { returnDocument: "before" },
  );
  if (!done) return null;
  await stopTranscriber(ports.transcriber, done.transcriberSessionId);
  await stopTranscriber(ports.transcriber, done.assistantSessionId);
  const roomId = String(room._id);
  for (const memberId of done.present) {
    await closeSession(ports, roomId, memberId);
  }
  const { members } = await audienceOf(ports.mongo, room.conversationId);
  await publishRoom(ports, room, "room-ended", by, members);
  for (const to of members) {
    await ports.notices.withdraw({
      type: "group-call",
      to,
      conversationId: room.conversationId,
      cercleId: room.cercleId,
    });
  }
  if (done.transcriptSentences > 0) {
    await ports.summaries.enqueue({ callId: roomId, callType: "ROOM" });
  }
  return (await ports.mongo.db.callRooms.findById(room._id)) ?? null;
}

// The fields of a pipeline `$set` that take a member out of the room, ending
// their screen share and the assistant they invited in the same write.
export const withoutMember = (memberId: string) => {
  const unless = (owner: "sharerId" | "assistantBy", field: string) => ({
    $cond: [{ $eq: [`$${owner}`, memberId] }, "$$REMOVE", `$${field}`],
  });
  return {
    present: {
      $filter: { input: "$present", cond: { $ne: ["$$this", memberId] } },
    },
    sharerId: unless("sharerId", "sharerId"),
    sharingSince: unless("sharerId", "sharingSince"),
    ...Object.fromEntries(
      assistantFieldNames.map((f) => [f, unless("assistantBy", f)]),
    ),
  };
};

// Takes a member out of an open room, and tells when their assistant left with
// them; false when they were not in it (or, with `seenBefore`, when they pinged
// since).
export async function takeOut(
  ports: Pick<RoomPorts, "mongo" | "events" | "now" | "transcriber">,
  room: CallRoomDocument,
  memberId: string,
  seenBefore?: Date,
): Promise<boolean> {
  const before = await ports.mongo.db.callRooms.raw.findOneAndUpdate(
    {
      _id: room._id,
      state: "OPEN",
      present: memberId,
      ...(seenBefore ? { [`seen.${memberId}`]: { $lte: seenBefore } } : {}),
    },
    [{ $set: { ...withoutMember(memberId), updatedAt: ports.now() } }],
    { returnDocument: "before" },
  );
  if (!before) return false;
  if (before.assistantBy === memberId) {
    await stopTranscriber(ports.transcriber, before.assistantSessionId);
    await publishRoom(ports, room, "assistant", memberId);
  }
  return true;
}

// Takes somebody who left, or was taken out of, a group or a Cercle out of its
// open calls: their relay sessions are closed, the others hear `left` (they do
// too), the call ends with its last participant and their ring is taken back.
export async function leaveRoomsOf(
  ports: RoomPorts,
  scope: RoomScope,
  memberId: string,
): Promise<void> {
  const rooms = await ports.mongo.db.callRooms.findMany({
    filter: { ...scope, state: "OPEN" },
  });
  for (const room of rooms) {
    await ports.notices.withdraw({
      type: "group-call",
      to: memberId,
      conversationId: room.conversationId,
      cercleId: room.cercleId,
    });
    if (!(await takeOut(ports, room, memberId))) continue;
    await closeSession(ports, String(room._id), memberId);
    const { members } = await audienceOf(ports.mongo, room.conversationId);
    await publishRoom(ports, room, "left", memberId, [
      ...new Set([...members, memberId]),
    ]);
    await endRoom(ports, room, "EMPTY", null);
  }
}

// Ends, for everyone, the open calls of a channel or a Cercle that is being
// closed or deleted. Call it while they can still be read: the members to tell
// come from them.
export async function endRoomsOf(
  ports: RoomPorts,
  scope: RoomScope,
  by: string,
): Promise<void> {
  const rooms = await ports.mongo.db.callRooms.findMany({
    filter: { ...scope, state: "OPEN" },
  });
  for (const room of rooms) {
    await endRoom(ports, room, "ENDED_FOR_ALL", by);
  }
}

// Ends the assistant of a conversation's open room when its persona is taken out
// of the conversation.
export async function dismissRoomAssistant(
  ports: Pick<RoomPorts, "mongo" | "events" | "now" | "transcriber">,
  conversationId: string,
  personaId: string,
): Promise<void> {
  const before = await ports.mongo.db.callRooms.raw.findOneAndUpdate(
    { conversationId, state: "OPEN", assistantPersonaId: personaId },
    { $unset: assistantUnset, $set: { updatedAt: ports.now() } },
    { returnDocument: "before" },
  );
  if (!before) return;
  await stopTranscriber(ports.transcriber, before.assistantSessionId);
  await publishRoom(ports, before, "assistant", null);
}
