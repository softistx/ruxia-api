import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import type { MessageDocument } from "../conversations/models";
import {
  limitedSpeech,
  messageNotReady,
  messageTooLong,
  nothingToSay,
  voiceUnavailable,
} from "./voice.errors";
import { type Speaker, VoiceUnavailable } from "./voice.integrity";
import { pickVoice, SPEECH_MAX_CHARS } from "./voice.rules";
import { speechText } from "./voice.utils";

// What a spoken message streams: the audio and its type.
export type Speech = {
  stream: ReadableStream<Uint8Array>;
  type: string;
};

// The text of a message read aloud with its persona's voice (spec 4.13), for
// one request. The message is found through the conversations' own read: the
// member's message in a live conversation of theirs, anything else is
// `conversations.errors.message-not-found`, the admin's request included.
export class SpeechService {
  constructor(
    private readonly ports: {
      mongo: Pick<AppMongo, "db">;
      messages: { find(id: string): Promise<MessageDocument> };
      speaker: Speaker;
      throttle: Pick<Throttle, "speeches">;
    },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("speech: an operation needs a viewer");
    return this.viewer;
  }

  // The voice of the persona the conversation was held with, null when it has
  // none, its persona is gone, or the conversation is not the member's (a
  // deleted persona keeps its voice, personas are soft-deleted).
  private async personaVoice(message: MessageDocument) {
    const conversation = await this.ports.mongo.db.conversations.raw.findOne({
      _id: message.conversationId,
      ownerId: this.actor.id,
    });
    if (conversation === null) return null;
    const persona = await this.ports.mongo.db.personas.raw.findOne(
      { _id: conversation.personaId },
      { projection: { voiceId: 1 } },
    );
    return persona?.voiceId ?? null;
  }

  // The audio of message `messageId`. Refusals, in order: 429
  // `voice.errors.too-many-speeches`; 404 `conversations.errors.message-not-found`;
  // 409 `voice.errors.message-not-ready` (still being written); 422
  // `voice.errors.nothing-to-say` (no text); 413 `voice.errors.message-too-long`;
  // 503 `voice.errors.unavailable` (no voice server, or no voice installed).
  async speak(messageId: string, signal: AbortSignal): Promise<Speech> {
    await limitedSpeech(this.ports.throttle.speeches(this.actor.id));
    const message = await this.ports.messages.find(messageId);
    if (message.status === "streaming") throw messageNotReady();
    const text = speechText(message.parts);
    if (text === "") throw nothingToSay();
    if (text.length > SPEECH_MAX_CHARS) throw messageTooLong();
    try {
      const voices = await this.ports.speaker.voices(signal);
      const voice = pickVoice(
        voices,
        await this.personaVoice(message),
        this.actor.locale,
      );
      if (voice === undefined) throw new VoiceUnavailable("no voice");
      return await this.ports.speaker.speak({ text, voice: voice.id }, signal);
    } catch (error) {
      if (error instanceof VoiceUnavailable) throw voiceUnavailable();
      throw error;
    }
  }
}
