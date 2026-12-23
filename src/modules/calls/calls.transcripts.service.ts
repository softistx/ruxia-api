import { ConflictError } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import { invalidInput } from "../../shared/errors";
import type { DirectEvents } from "../social/direct.events";
import { pairKey } from "../social/social.rules";
import { callNotFound } from "./calls.errors";
import {
  captionReaders,
  segmentOf,
  speakerIdOf,
  TRANSCRIPT_SEGMENTS_MAX,
  type TranscriptSegment,
  transcriptRoomOf,
} from "./calls.transcripts.rules";

export type CallTranscriptsPorts = {
  mongo: Pick<AppMongo, "db">;
  events: DirectEvents;
  // Seals a sentence's text, its id as the context.
  seal: (context: string, text: string) => string;
  now: () => Date;
  warn: (message: string) => void;
};

// The call a relay room is for, as far as transcripts go.
type Heard = {
  callId: string;
  callType: "CALL" | "ROOM";
  conversationId: string;
  sessionId: string | null | undefined;
  participants: readonly string[];
  captions: Record<string, string> | undefined;
};

// The sentences the transcribing agent sends in: kept sealed, and pushed to the
// participants who read captions.
export class CallTranscriptsService {
  constructor(private readonly ports: CallTranscriptsPorts) {}

  // Keeps one sentence; the same one twice is kept once. A full call drops it.
  // Refusals: 400 (not a sentence), 404 (no such call being transcribed by
  // this session, or a speaker who is not in it).
  async ingest(body: unknown): Promise<{ id: string } | { dropped: true }> {
    const segment = segmentOf(body);
    if (!segment) {
      throw invalidInput([{ path: "text", code: "validation.errors.invalid" }]);
    }
    const heard = await this.heard(segment);
    const speakerId = speakerIdOf(segment.speaker);
    if (!speakerId || !heard.participants.includes(speakerId)) {
      throw callNotFound();
    }
    const { callTranscripts } = this.ports.mongo.db;
    const known = await this.existing(heard.callId, segment);
    if (known) return { id: known };
    const kept = await callTranscripts.count({ callId: heard.callId });
    if (kept >= TRANSCRIPT_SEGMENTS_MAX) {
      this.ports.warn(
        `transcript of call ${heard.callId} is full: ${kept} sentences, one dropped`,
      );
      return { dropped: true };
    }
    const added = await this.store(heard, segment, speakerId);
    if (added.fresh) await this.caption(heard, segment, speakerId, added.id);
    return { id: added.id };
  }

  private async heard(segment: TranscriptSegment): Promise<Heard> {
    const room = transcriptRoomOf(segment.room);
    if (!room) throw callNotFound();
    const found =
      room.callType === "CALL"
        ? await this.call(room.id)
        : await this.room(room.id);
    if (!found || found.sessionId !== segment.session) throw callNotFound();
    return found;
  }

  private async call(callId: string): Promise<Heard | null> {
    const call = await this.ports.mongo.db.calls.findById(callId);
    if (call?.state !== "ACTIVE" || !call.transcriptionBy) return null;
    return {
      callId,
      callType: "CALL",
      conversationId: pairKey(call.callerId, call.calleeId),
      sessionId: call.transcriberSessionId,
      participants: [call.callerId, call.calleeId],
      captions: call.captions,
    };
  }

  private async room(roomId: string): Promise<Heard | null> {
    const room = await this.ports.mongo.db.callRooms.findById(roomId);
    if (room?.state !== "OPEN" || !room.transcriptionBy) return null;
    return {
      callId: roomId,
      callType: "ROOM",
      conversationId: room.conversationId,
      sessionId: room.transcriberSessionId,
      participants: room.present,
      captions: room.captions,
    };
  }

  private async existing(callId: string, segment: TranscriptSegment) {
    const found = await this.ports.mongo.db.callTranscripts.findFirst({
      callId,
      sessionId: segment.session,
      segmentId: segment.segment,
    });
    return found ? String(found._id) : null;
  }

  // The next `seq` is taken by the unique index: a sentence that lost the race
  // takes the one after.
  private async store(
    heard: Heard,
    segment: TranscriptSegment,
    speakerId: string,
  ): Promise<{ id: string; fresh: boolean }> {
    const { callTranscripts } = this.ports.mongo.db;
    const _id = new ObjectId();
    const id = String(_id);
    for (let attempt = 0; ; attempt++) {
      const last = await callTranscripts.findMany({
        filter: { callId: heard.callId },
        sort: { seq: -1 },
        limit: 1,
      });
      try {
        await callTranscripts.create({
          _id,
          callId: heard.callId,
          callType: heard.callType,
          conversationId: heard.conversationId,
          speakerId,
          seq: (last[0]?.seq ?? 0) + 1,
          sessionId: segment.session,
          segmentId: segment.segment,
          language: segment.language,
          text: this.ports.seal(id, segment.text),
          startedAt: this.ports.now(),
        });
        return { id, fresh: true };
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt >= 5) throw error;
        const known = await this.existing(heard.callId, segment);
        if (known) return { id: known, fresh: false };
      }
    }
  }

  // The only event that carries what was said, to those who asked for it.
  private async caption(
    heard: Heard,
    segment: TranscriptSegment,
    speakerId: string,
    segmentId: string,
  ) {
    const event = {
      type: "caption" as const,
      segmentId,
      language: segment.language,
      translated: false,
      callId: heard.callId,
      conversationId: heard.conversationId,
      memberId: speakerId,
      text: segment.text,
      at: this.ports.now().toISOString(),
    };
    await Promise.allSettled(
      captionReaders(heard.participants, heard.captions).map((id) =>
        this.ports.events.publish(id, event),
      ),
    );
  }
}
