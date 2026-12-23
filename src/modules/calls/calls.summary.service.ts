import type { AppMongo } from "../../config/db";
import type { AiRunner } from "../social/services/ai-runner.service";
import type { CallSummaryPosts } from "../social/services/call-summary-posts.service";
import { pairKey } from "../social/social.rules";
import { isAiBudget } from "./calls.captions.rules";
import {
  SUMMARY_MAX_TOKENS,
  SUMMARY_SYSTEM,
  summaryInput,
  summaryOf,
  summaryPayers,
} from "./calls.summary.rules";
import type { TranscriptCallType } from "./calls.transcripts.model";

export type CallSummaryJob = { callId: string; callType: TranscriptCallType };

export type CallTranscriptLine = {
  speakerId: string;
  speaker: string;
  text: string;
  at: Date;
};

export type CallTranscriptLinesPorts = {
  mongo: Pick<AppMongo, "db">;
  unseal: (context: string, sealed: string) => string | null;
  names: (
    ids: readonly string[],
  ) => Promise<readonly { id: string; name: string }[]>;
};

// What was said in a call, in order, with who said it. It checks no access:
// its callers do (a conversation's summary message, or the system's job).
export class CallTranscriptLines {
  constructor(private readonly ports: CallTranscriptLinesPorts) {}

  async of(callId: string): Promise<CallTranscriptLine[]> {
    const rows = await this.ports.mongo.db.callTranscripts.findMany({
      filter: { callId },
      sort: { seq: 1 },
    });
    if (rows.length === 0) return [];
    const found = await this.ports.names([
      ...new Set(rows.map((row) => row.speakerId)),
    ]);
    const names = new Map(found.map((member) => [member.id, member.name]));
    return rows.flatMap((row) => {
      const text = this.ports.unseal(String(row._id), row.text);
      if (text === null) return [];
      return {
        speakerId: row.speakerId,
        speaker: names.get(row.speakerId) ?? "",
        text,
        at: row.startedAt,
      };
    });
  }
}

export type CallSummariesPorts = {
  mongo: Pick<AppMongo, "db">;
  lines: Pick<CallTranscriptLines, "of">;
  posts: Pick<CallSummaryPosts, "resume" | "disappearing" | "post">;
  // The AI helpers' runner: it counts the call in the requester's spend.
  runner: Pick<AiRunner, "run">;
  // The members, among these, who refused that what they say is processed.
  optedOut: (ids: readonly string[]) => Promise<Set<string>>;
  warn: (message: string) => void;
};

// The ended call, as far as its summary goes.
type Ended = {
  conversationId: string;
  starterId: string;
  parties: readonly string[];
  startedAt: Date;
  endedAt: Date;
};

// Posts the summary of a transcribed call that ended, from the background: a
// system job that logs no content.
export class CallSummaries {
  constructor(private readonly ports: CallSummariesPorts) {}

  async write({ callId, callType }: CallSummaryJob): Promise<void> {
    const call = await this.ended(callId, callType);
    if (!call) return;
    const { conversationId, starterId, parties, startedAt, endedAt } = call;
    const target = {
      callId,
      callType,
      conversationId,
      senderId: starterId,
      parties,
    };
    if (await this.ports.posts.resume(target)) return this.keep(callId);
    const lines = await this.ports.lines.of(callId);
    if (lines.length === 0) return;
    const disappearing = await this.ports.posts.disappearing(target);
    const posted = await this.ports.posts.post({
      ...target,
      startedAt,
      endedAt,
      summary: disappearing
        ? null
        : await this.summarise(callType, call, lines),
    });
    if (posted) await this.keep(callId);
  }

  // The message holds the transcript now: it no longer expires by itself.
  private async keep(callId: string) {
    await this.ports.mongo.db.callTranscripts.raw.updateMany(
      { callId },
      { $set: { expiresAt: null } },
    );
  }

  private async ended(
    callId: string,
    callType: TranscriptCallType,
  ): Promise<Ended | null> {
    const { calls, callRooms } = this.ports.mongo.db;
    if (callType === "CALL") {
      const call = await calls.findById(callId);
      if (call?.state !== "ENDED") return null;
      return {
        conversationId: pairKey(call.callerId, call.calleeId),
        starterId: call.callerId,
        parties: [call.callerId, call.calleeId],
        startedAt: call.answeredAt ?? call.createdAt,
        endedAt: call.endedAt ?? call.updatedAt,
      };
    }
    const room = await callRooms.findById(callId);
    if (room?.state !== "ENDED") return null;
    return {
      conversationId: room.conversationId,
      starterId: room.startedBy,
      parties: [],
      startedAt: room.createdAt,
      endedAt: room.endedAt ?? room.updatedAt,
    };
  }

  // Null when there is no summary: the message still gets its transcript.
  private async summarise(
    callType: TranscriptCallType,
    call: Ended,
    lines: readonly CallTranscriptLine[],
  ): Promise<string | null> {
    try {
      const speakers = [...new Set(lines.map((line) => line.speakerId))];
      const refused = await this.ports.optedOut([call.starterId, ...speakers]);
      const said = lines.filter((line) => !refused.has(line.speakerId));
      if (said.length === 0) return null;
      const adultsOnly = await this.adultsOnly(callType, call.conversationId);
      for (const requesterId of summaryPayers(
        call.starterId,
        speakers,
        refused,
      )) {
        const answer = await this.ask(requesterId, adultsOnly, said);
        if (answer !== null) return summaryOf(answer);
      }
    } catch (error) {
      this.ports.warn(`call summary failed: ${(error as Error).name}`);
    }
    return null;
  }

  // Null when this member's AI budget is spent: the next one pays.
  private async ask(
    requesterId: string,
    adultsOnly: boolean,
    lines: readonly CallTranscriptLine[],
  ): Promise<string | null> {
    try {
      return await this.ports.runner.run({
        requesterId,
        adultsOnly,
        system: SUMMARY_SYSTEM,
        user: summaryInput(lines),
        maxTokens: SUMMARY_MAX_TOKENS,
      });
    } catch (error) {
      if (!isAiBudget(error)) throw error;
      return null;
    }
  }

  // A 1:1 call and a Cercle's channel are never 18+. A conversation that is
  // neither a channel nor a group any more is taken for 18+.
  private async adultsOnly(
    callType: TranscriptCallType,
    conversationId: string,
  ) {
    if (callType === "CALL") return false;
    const { groups, cercleChannels } = this.ports.mongo.db;
    const group = await groups.findById(conversationId);
    if (group) return group.adultsOnly ?? false;
    return !(await cercleChannels.findById(conversationId));
  }
}
