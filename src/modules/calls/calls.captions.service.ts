import { ObjectId } from "mongodb";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { Background } from "../../shared/background";
import {
  clip,
  languageOf,
  parseTranslations,
  translateSystem,
} from "../social/ai-assist.rules";
import type { DirectEvents } from "../social/direct.events";
import type { AiRunner } from "../social/services/ai-runner.service";
import {
  captionOf,
  isAiBudget,
  isCallNotFound,
  translationTargets,
} from "./calls.captions.rules";
import { callNotFound, invalidLanguage } from "./calls.errors";
import type { CallRoomsService } from "./calls.rooms.service";
import type { CallsService } from "./calls.service";
import type { TranscriptCallType } from "./calls.transcripts.model";
import { TRANSCRIPT_TEXT_MAX } from "./calls.transcripts.rules";

const TRANSLATE_MAX_TOKENS = 1500;

const disappears = (timer: string | null | undefined) =>
  (timer ?? "OFF") !== "OFF";

export type CaptionTranslatorPorts = {
  mongo: Pick<AppMongo, "db">;
  events: DirectEvents;
  seal: (context: string, text: string) => string;
  // The AI helpers' runner: it counts the call in the requester's spend.
  runner: Pick<AiRunner, "run">;
  // The members, among these, who refused that what they say is processed.
  optedOut: (ids: readonly string[]) => Promise<Set<string>>;
  background: Pick<Background, "run">;
  now: () => Date;
};

// A sentence just kept, with who hears the call.
export type SpokenSentence = {
  segmentId: string;
  callId: string;
  callType: TranscriptCallType;
  conversationId: string;
  speakerId: string;
  language: string;
  text: string;
  participants: readonly string[];
  captions: Record<string, string> | undefined;
};

// Translates a new sentence once per language its readers ask for, keeps the
// translation sealed and pushes it to those readers. Nobody waits for it.
export class CaptionTranslator {
  constructor(private readonly ports: CaptionTranslatorPorts) {}

  translate(sentence: SpokenSentence) {
    this.ports.background.run("caption translation", () => this.all(sentence));
  }

  private async all(sentence: SpokenSentence) {
    const targets = translationTargets(
      sentence.participants,
      sentence.captions,
      sentence.language,
    );
    if (targets.length === 0) return;
    const refused = await this.ports.optedOut([sentence.speakerId]);
    if (refused.has(sentence.speakerId)) return;
    const conversation = await this.conversation(sentence);
    // No model reads what is said in a disappearing conversation.
    if (!conversation || conversation.disappearing) return;
    const { adultsOnly } = conversation;
    const done = await Promise.allSettled(
      targets.map(([language, readers]) =>
        this.one(sentence, adultsOnly, language, readers),
      ),
    );
    const failed = done.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  // Null when the group or channel is gone. A 1:1 call and a Cercle's channel
  // are never 18+.
  private async conversation({ callType, conversationId }: SpokenSentence) {
    const { directConversations, groups, cercleChannels } = this.ports.mongo.db;
    if (callType === "CALL") {
      const pair = await directConversations.findById(conversationId);
      return { adultsOnly: false, disappearing: disappears(pair?.ephemeral) };
    }
    const group = await groups.findById(conversationId);
    if (group) {
      return {
        adultsOnly: group.adultsOnly ?? false,
        disappearing: disappears(group.ephemeral),
      };
    }
    const channel = await cercleChannels.findById(conversationId);
    if (!channel) return null;
    return { adultsOnly: false, disappearing: disappears(channel.ephemeral) };
  }

  private async one(
    sentence: SpokenSentence,
    adultsOnly: boolean,
    language: string,
    readers: readonly string[],
  ) {
    const text = await this.ask(sentence, adultsOnly, language, readers);
    if (text === null) return;
    const { segmentId } = sentence;
    const sealed = this.ports.seal(`${segmentId}:${language}`, text);
    const kept = await this.ports.mongo.db.callTranscripts.raw.updateOne(
      { _id: new ObjectId(segmentId) },
      { $set: { [`translations.${language}`]: sealed } },
    );
    // Purged while the model answered.
    if (kept.matchedCount === 0) return;
    const event = {
      type: "caption" as const,
      segmentId,
      language,
      translated: true,
      callId: sentence.callId,
      conversationId: sentence.conversationId,
      memberId: sentence.speakerId,
      text,
      at: this.ports.now().toISOString(),
    };
    await Promise.allSettled(
      readers.map((id) => this.ports.events.publish(id, event)),
    );
  }

  // The first reader within budget pays; with none, the sentence stays as said.
  private async ask(
    sentence: SpokenSentence,
    adultsOnly: boolean,
    language: string,
    readers: readonly string[],
  ) {
    const items = [{ id: sentence.segmentId, text: sentence.text }];
    for (const requesterId of readers) {
      try {
        const answer = await this.ports.runner.run({
          requesterId,
          adultsOnly,
          system: translateSystem(language),
          user: JSON.stringify({ items }),
          maxTokens: TRANSLATE_MAX_TOKENS,
        });
        const text = parseTranslations(answer).get(sentence.segmentId);
        return text ? clip(text, 2 * TRANSCRIPT_TEXT_MAX) : null;
      } catch (error) {
        if (!isAiBudget(error)) throw error;
      }
    }
    return null;
  }
}

export type CallCaptionsPorts = {
  mongo: Pick<AppMongo, "db">;
  unseal: (context: string, sealed: string) => string | null;
  calls: Pick<CallsService, "find">;
  rooms: Pick<CallRoomsService, "find">;
};

// What was said in a call, for a reader who reconnects: the parties of a 1:1
// call, those in a group call. Kept translations only, never a model call.
export class CallCaptionsService {
  constructor(
    private readonly ports: CallCaptionsPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get me() {
    if (!this.viewer) throw new Error("calls: needs a viewer");
    return this.viewer.id;
  }

  // The last `last` sentences, oldest first, in the language asked (else the
  // viewer's caption language on this call).
  async list(callId: string, language: string | null, last: number) {
    const captions = await this.captionsOf(callId);
    const tag = language === null ? (captions?.[this.me] ?? null) : language;
    if (tag !== null && languageOf(tag) === null) throw invalidLanguage();
    const found = await this.ports.mongo.db.callTranscripts.findMany({
      filter: { callId },
      sort: { seq: -1 },
      limit: last,
    });
    return found
      .reverse()
      .flatMap((row) => captionOf(row, tag, this.ports.unseal) ?? []);
  }

  // The caption languages of the call or group call, when the viewer is in it.
  private async captionsOf(callId: string) {
    try {
      return (await this.ports.calls.find(callId)).captions;
    } catch (error) {
      if (!isCallNotFound(error)) throw error;
    }
    const room = await this.ports.rooms.find(callId);
    if (!room.present.includes(this.me)) throw callNotFound();
    return room.captions;
  }
}
