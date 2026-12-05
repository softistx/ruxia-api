import type { Viewer } from "../../auth/viewer";
import type { Throttle } from "../../limits/throttle";
import { inspectClip } from "./voice.audio";
import type { VoiceClips } from "./voice.clips.service";
import {
  clipNotFound,
  clipTooLong,
  limitedTranscription,
  noSpeech,
  tooManyTranscriptions,
  voiceUnavailable,
} from "./voice.errors";
import type { TranscribeGate } from "./voice.gate";
import {
  type Speaker,
  type Transcriber,
  VoiceTimeout,
  VoiceUnavailable,
} from "./voice.integrity";
import {
  BUSY_RETRY_SECONDS,
  CLIP_MAX_SECONDS,
  familyOf,
  type Voice,
} from "./voice.rules";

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
      clips: Pick<VoiceClips, "read" | "forget" | "release">;
      transcriber: Transcriber;
      speaker: Pick<Speaker, "voices">;
      throttle: Pick<Throttle, "transcriptions">;
      gate: Pick<TranscribeGate, "enter">;
    },
    private readonly viewer: Viewer | null,
    // The request's: aborted when the client leaves.
    private readonly signal: AbortSignal,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("voice: an operation needs a viewer");
    return this.viewer.id;
  }

  // Transcribes the member's clip `mediaKey` and removes it. Refusals, in
  // order: 429 `voice.errors.too-many-transcriptions` (counted before the clip
  // is read; also when this member already has one running or the server is
  // full); 404 `voice.errors.clip-not-found` (unknown, another member's,
  // already transcribed, or audio that is not what it declares); 503
  // `voice.errors.unavailable` (the clip is kept, the member may try again);
  // 413 `voice.errors.clip-too-long` (over five minutes by its header, its
  // size, or the time it took; the clip is removed). A member who leaves
  // before the answer keeps the clip.
  async transcribe(mediaKey: string): Promise<Transcription> {
    const actor = this.actor;
    await limitedTranscription(this.ports.throttle.transcriptions(actor));
    const leave = this.ports.gate.enter(actor);
    if (leave === undefined) throw tooManyTranscriptions(BUSY_RETRY_SECONDS);
    try {
      return await this.run(actor, mediaKey);
    } finally {
      leave();
    }
  }

  // The clip is claimed by `read` and held until this call forgets it (done)
  // or gives it back (kept for another try), so a second `transcribe` of it
  // meanwhile is `clip-not-found`.
  private async run(actor: string, mediaKey: string): Promise<Transcription> {
    const clip = await this.ports.clips.read(actor, mediaKey);
    if (clip === undefined) throw clipNotFound();
    let settled = false;
    const forget = async () => {
      settled = true;
      await this.ports.clips.forget(actor, mediaKey);
    };
    try {
      return await this.transcribeClaimed(clip, forget);
    } finally {
      if (!settled) {
        await this.ports.clips.release(actor, mediaKey).catch(() => undefined);
      }
    }
  }

  private async transcribeClaimed(
    clip: { bytes: Uint8Array; type: string },
    forget: () => Promise<void>,
  ): Promise<Transcription> {
    const checked = inspectClip(clip.bytes, clip.type);
    if (!checked.ok) {
      await forget();
      throw checked.reason === "long" ? clipTooLong() : clipNotFound();
    }
    const heard = await this.hear(clip, forget);
    // Removed once the answer can be delivered, kept when the member left.
    if (this.signal.aborted) return heard;
    await forget();
    if (heard.durationSeconds > CLIP_MAX_SECONDS) throw clipTooLong();
    return heard;
  }

  // The words Whisper hears in `clip`. Only the deadline stops the call (a
  // member who leaves does not stop Whisper, so the gate's place stays held
  // until it settles); past it, `onTooLong` runs (the clip is removed) and the
  // recording is `clip-too-long`; Whisper down is `unavailable`.
  private async hear(
    clip: { bytes: Uint8Array; type: string },
    onTooLong: () => Promise<void>,
  ): Promise<Transcription> {
    const deadline = AbortSignal.timeout(TRANSCRIBE_DEADLINE_MS);
    try {
      return await this.ports.transcriber.transcribe(
        { bytes: clip.bytes, type: clip.type },
        deadline,
      );
    } catch (error) {
      if (deadline.aborted || error instanceof VoiceTimeout) {
        await onTooLong();
        throw clipTooLong();
      }
      if (error instanceof VoiceUnavailable) throw voiceUnavailable();
      throw error;
    }
  }

  // The words of a voice message a send carries: the same limit, gate, checks
  // and deadline as `transcribe`, on bytes the caller holds (nothing is claimed
  // or removed: the file stays the message's). Refusals: 429 as `transcribe`;
  // 413 `clip-too-long` (over five minutes, or the deadline); 404
  // `clip-not-found` (audio that is not what it declares); 503 `unavailable`;
  // 422 `no-speech` (a recording with no words).
  async transcribeAudio(clip: {
    bytes: Uint8Array;
    type: string;
  }): Promise<Transcription> {
    const actor = this.actor;
    await limitedTranscription(this.ports.throttle.transcriptions(actor));
    const leave = this.ports.gate.enter(actor);
    if (leave === undefined) throw tooManyTranscriptions(BUSY_RETRY_SECONDS);
    try {
      const checked = inspectClip(clip.bytes, clip.type);
      if (!checked.ok) {
        throw checked.reason === "long" ? clipTooLong() : clipNotFound();
      }
      const heard = await this.hear(clip, async () => undefined);
      if (heard.durationSeconds > CLIP_MAX_SECONDS) throw clipTooLong();
      if (heard.text.trim() === "") throw noSpeech();
      return heard;
    } finally {
      leave();
    }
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
