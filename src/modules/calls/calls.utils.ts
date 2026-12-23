import type { AppMongo } from "../../config/db";
import type { NoticePort } from "../notifications";
import type { DirectEvents } from "../social/direct.events";
import { assistantUnset } from "./calls.assistant.utils";
import type { CallDocument } from "./calls.model";
import { transcriptionUnset } from "./calls.transcription.utils";

export type CallChange =
  | "ringing"
  | "answered"
  | "declined"
  | "ended"
  | "missed"
  | "cancelled"
  | "share"
  | "transcription"
  | "assistant";

export interface CallEventPorts {
  mongo: Pick<AppMongo, "as" | "db">;
  events: DirectEvents;
  notices: NoticePort;
  now: () => Date;
}

// Tells the callee a call they did not answer is over: missed, or cancelled by
// the caller while it rang. It never throws (the publisher logs its failure).
export function noticeMissed(
  ports: Pick<CallEventPorts, "notices">,
  call: CallDocument,
) {
  return ports.notices.publish({
    type: "call-missed",
    to: call.calleeId,
    from: call.callerId,
    callId: String(call._id),
    kind: call.kind,
  });
}

// Withdraws the callee's `call-incoming` notice of a call that stopped ringing:
// the call sheet or the missed notice says the rest. It never throws.
export function withdrawIncoming(
  ports: Pick<CallEventPorts, "notices">,
  call: CallDocument,
) {
  return ports.notices.withdraw({
    type: "call-incoming",
    to: call.calleeId,
    callId: String(call._id),
  });
}

// Tells both parties how a call moved: ids and the change, never more. The
// state is already written, so a failed publish is dropped (the next read
// shows the call as it is).
export async function publishCall(
  ports: Pick<CallEventPorts, "events" | "now">,
  call: CallDocument,
  change: CallChange,
  by: string | null,
) {
  const event = {
    type: "call" as const,
    callId: String(call._id),
    change,
    memberId: by,
    at: ports.now().toISOString(),
  };
  await Promise.allSettled([
    ports.events.publish(call.callerId, event),
    ports.events.publish(call.calleeId, event),
  ]);
}

// Moves a call out of `from` only if it is still there: null when another
// request got there first (two answers, an answer racing the sweep). A screen
// share does not outlive the move, nor does an assistant or a transcription
// (`onAgent` gets the session of each agent in the room, to stop it).
export async function moveFrom(
  ports: Pick<CallEventPorts, "mongo" | "now">,
  call: CallDocument,
  from: CallDocument["state"],
  patch: Partial<CallDocument>,
  onAgent?: (sessionId: string) => void,
): Promise<CallDocument | null> {
  const before = await ports.mongo.db.calls.raw.findOneAndUpdate(
    { _id: call._id, state: from },
    {
      $set: { ...patch, updatedAt: ports.now() },
      $unset: {
        sharerId: "",
        sharingSince: "",
        ...transcriptionUnset,
        ...assistantUnset,
      },
    },
    { returnDocument: "before" },
  );
  if (!before) return null;
  for (const id of [before.transcriberSessionId, before.assistantSessionId]) {
    if (id) onAgent?.(id);
  }
  return (await ports.mongo.db.calls.findById(call._id)) ?? null;
}

// Marks a ringing call MISSED and tells both parties (once: the loser of a
// race publishes nothing).
export async function markMissed(ports: CallEventPorts, call: CallDocument) {
  const missed = await moveFrom(ports, call, "RINGING", {
    state: "MISSED",
    endReason: "MISSED",
    endedAt: ports.now(),
  });
  if (!missed) return (await ports.mongo.db.calls.findById(call._id)) ?? call;
  await publishCall(ports, missed, "missed", null);
  await withdrawIncoming(ports, missed);
  await noticeMissed(ports, missed);
  return missed;
}
