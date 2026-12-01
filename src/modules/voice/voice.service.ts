import type { Viewer } from "../../auth/viewer";
import type { Throttle } from "../../limits/throttle";
import type { VoiceClips } from "./voice.clips.service";
import {
  clipNotFound,
  clipTooLong,
  limitedTranscription,
  voiceUnavailable,
} from "./voice.errors";
import {
  type Speaker,
  type Transcriber,
  VoiceUnavailable,
} from "./voice.integrity";
import { CLIP_MAX_SECONDS, familyOf, type Voice } from "./voice.rules";

// How long a transcription may take before the request gives up.
export const TRANSCRIBE_DEADLINE_MS = 130_000;
export const VOICES_DEADLINE_MS = 35_000;

// What a member says through `transcribe`: the text, the language the server
// heard (null when it did not say) and how long the audio lasts.
export type Transcription = {
  text: string;
  language: string | null;
  durationSeconds: number;
};

// The speech to text and the voices a member may pick, for one request.
export class VoiceService {
  constructor(
    private readonly ports: {
      clips: Pick<VoiceClips, "read" | "forget">;
      transcriber: Transcriber;
      speaker: Pick<Speaker, "voices">;
      throttle: Pick<Throttle, "transcriptions">;
    },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("voice: an operation needs a viewer");
    return this.viewer.id;
  }

  // Transcribes the member's clip `mediaKey` and removes it. Refusals, in
  // order: 429 `voice.errors.too-many-transcriptions` (counted before the clip
  // is read); 404 `voice.errors.clip-not-found` (unknown, another member's,
  // already transcribed); 503 `voice.errors.unavailable` (the clip is kept, the
  // member may try again); 413 `voice.errors.clip-too-long` (the clip is
  // removed).
  async transcribe(mediaKey: string): Promise<Transcription> {
    await limitedTranscription(this.ports.throttle.transcriptions(this.actor));
    const clip = await this.ports.clips.read(this.actor, mediaKey);
    if (clip === undefined) throw clipNotFound();
    let heard: Awaited<ReturnType<Transcriber["transcribe"]>>;
    try {
      heard = await this.ports.transcriber.transcribe(
        { bytes: clip.bytes, type: clip.type },
        AbortSignal.timeout(TRANSCRIBE_DEADLINE_MS),
      );
    } catch (error) {
      if (error instanceof VoiceUnavailable) throw voiceUnavailable();
      throw error;
    }
    await this.ports.clips.forget(this.actor, mediaKey);
    if (heard.durationSeconds > CLIP_MAX_SECONDS) throw clipTooLong();
    return heard;
  }

  // The installed voices, those of one language when `language` is given
  // (`fr`, `fr_FR` and `fr-CA` all read `fr`), by id.
  async voices(language: string | null | undefined): Promise<Voice[]> {
    let all: Voice[];
    try {
      all = await this.ports.speaker.voices(
        AbortSignal.timeout(VOICES_DEADLINE_MS),
      );
    } catch (error) {
      if (error instanceof VoiceUnavailable) throw voiceUnavailable();
      throw error;
    }
    const family = language ? familyOf(language) : undefined;
    return all
      .filter((voice) => family === undefined || voice.language === family)
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
