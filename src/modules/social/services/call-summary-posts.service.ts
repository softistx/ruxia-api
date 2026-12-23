import { ObjectId } from "mongodb";
import type { AppMongo } from "../../../config/db";
import { isDuplicateKey } from "../../../shared/retry";
import type { TranscriptCallType } from "../../calls/calls.transcripts.model";
import type { DirectEvents } from "../direct.events";
import { expiryOf } from "../ephemeral.rules";

export type CallSummaryPostsPorts = {
  mongo: Pick<AppMongo, "as" | "db">;
  // Seals the summary, the message id as the context.
  seal: (context: string, text: string) => string;
  events: DirectEvents;
  now: () => Date;
};

export type CallSummaryPost = {
  callId: string;
  callType: TranscriptCallType;
  // The pair of a 1:1 call, the group or channel of a group call.
  conversationId: string;
  // Who rang or started the call.
  senderId: string;
  // The two parties of a 1:1 call (their conversation may not exist yet).
  parties: readonly string[];
  startedAt: Date;
  endedAt: Date;
  summary: string | null;
};

// What says where a call's summary goes.
export type CallSummaryTarget = Pick<
  CallSummaryPost,
  "callId" | "callType" | "conversationId" | "senderId" | "parties"
>;

// Where the summary goes, and who hears of it.
type Place = {
  timer: Parameters<typeof expiryOf>[0];
  members: readonly string[];
  lastMessageAt: Date | null;
  bump: (messageId: string, at: Date) => Promise<unknown>;
};

// The message the system posts in a conversation when a transcribed call ends:
// one per call, no notice and no search entry (the text is a model's).
export class CallSummaryPosts {
  constructor(private readonly ports: CallSummaryPostsPorts) {}

  async has(callId: string): Promise<boolean> {
    const found = await this.ports.mongo.db.directMessages.findFirst({
      "call.callId": callId,
    } as never);
    return found !== undefined && found !== null;
  }

  // Whether the call has its summary. When it does, finishes what a post cut
  // short may have left: the conversation's last message and the live event.
  async resume(target: CallSummaryTarget): Promise<boolean> {
    const found = await this.ports.mongo.db.directMessages.findFirst({
      "call.callId": target.callId,
    } as never);
    if (!found) return false;
    const place = found.deletedAt ? null : await this.place(target);
    if (!place) return true;
    const id = String(found._id);
    if (!place.lastMessageAt || place.lastMessageAt < found.createdAt) {
      await place.bump(id, found.createdAt);
    }
    await this.publish(place.members, target, id);
    return true;
  }

  // Whether messages disappear in the call's conversation: no model then reads
  // what was said.
  async disappearing(target: CallSummaryTarget): Promise<boolean> {
    const place = await this.place(target);
    return place !== null && place.timer !== "OFF";
  }

  // False when nothing was posted: the call has its summary already, or its
  // conversation is gone.
  async post(input: CallSummaryPost): Promise<boolean> {
    const place = await this.place(input);
    if (!place) return false;
    const _id = new ObjectId();
    const id = String(_id);
    const now = this.ports.now();
    const { callId, callType, startedAt, endedAt, summary } = input;
    try {
      await this.ports.mongo.as(input.senderId).db.directMessages.create({
        _id,
        conversationId: input.conversationId,
        senderId: input.senderId,
        kind: "CALL_SUMMARY",
        body: summary === null ? "" : this.ports.seal(id, summary),
        expiresAt: expiryOf(place.timer, false, now),
        call: { callId, callType, startedAt, endedAt },
      });
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
    await place.bump(id, now);
    await this.publish(place.members, input, id);
    return true;
  }

  // Takes the summaries of these calls away (their 1:1 calls are purged).
  async forget(callIds: readonly string[]): Promise<void> {
    await this.ports.mongo.db.directMessages.raw.deleteMany({
      "call.callId": { $in: [...callIds] },
    } as never);
  }

  // Empties the AI text of these calls' summaries (a speaker's account goes).
  async unsummarize(callIds: readonly string[]): Promise<void> {
    await this.ports.mongo.db.directMessages.raw.updateMany(
      { "call.callId": { $in: [...callIds] } } as never,
      { $set: { body: "" } },
    );
  }

  private place(input: CallSummaryTarget): Promise<Place | null> {
    return input.callType === "CALL" ? this.pair(input) : this.space(input);
  }

  private async pair(input: CallSummaryTarget): Promise<Place> {
    const { directConversations } = this.ports.mongo.as(input.senderId).db;
    const id = input.conversationId;
    let found = await directConversations.findById(id);
    if (!found) {
      await directConversations.upsert(
        { _id: id },
        { memberIds: [...input.parties].sort() },
      );
      found = await directConversations.findById(id);
    }
    return {
      timer: found?.ephemeral ?? "OFF",
      members: input.parties,
      lastMessageAt: found?.lastMessageAt ?? null,
      bump: (messageId, at) =>
        directConversations.update(id, {
          lastMessageAt: at,
          lastMessageId: messageId,
        }),
    };
  }

  private async space(input: CallSummaryTarget): Promise<Place | null> {
    const { groups, cercleChannels, cercles } = this.ports.mongo.db;
    const id = input.conversationId;
    const bumpOf = (messageId: string, at: Date) =>
      ({ $set: { lastMessageAt: at, lastMessageId: messageId } }) as const;
    const group = await groups.findById(id);
    if (group) {
      return {
        timer: group.ephemeral,
        members: group.members.map((m) => m.memberId),
        lastMessageAt: group.lastMessageAt ?? null,
        bump: (messageId, at) =>
          groups.raw.updateOne({ _id: id }, bumpOf(messageId, at)),
      };
    }
    const channel = await cercleChannels.findById(id);
    if (!channel) return null;
    const cercle = await cercles.findById(channel.cercleId);
    if (!cercle) return null;
    return {
      timer: channel.ephemeral,
      members: cercle.members.map((m) => m.memberId),
      lastMessageAt: channel.lastMessageAt ?? null,
      bump: (messageId, at) =>
        cercleChannels.raw.updateOne({ _id: id }, bumpOf(messageId, at)),
    };
  }

  // The message is written, so a failed publish is dropped.
  private async publish(
    members: readonly string[],
    input: CallSummaryTarget,
    messageId: string,
  ) {
    const event = {
      type: "message" as const,
      conversationId: input.conversationId,
      messageId,
      change: "new" as const,
      memberId: input.senderId,
    };
    await Promise.allSettled(
      members.map((id) => this.ports.events.publish(id, event)),
    );
  }
}
