import { TranscribeGate } from "./voice.gate";
import type { Voice } from "./voice.rules";

// A voice server that is not configured, down, or that answered nonsense. The
// message never carries what the server said.
export class VoiceUnavailable extends Error {
  constructor(reason: string) {
    super(`voice unavailable: ${reason}`);
    this.name = "VoiceUnavailable";
  }
}

// A voice server that did not answer within its deadline: a clip that long to
// transcribe is too long.
export class VoiceTimeout extends VoiceUnavailable {
  constructor() {
    super("the server took too long");
    this.name = "VoiceTimeout";
  }
}

// What the Whisper server answers for one clip.
export type Transcript = {
  text: string;
  // The language it detected (or was told), lower case; null when unknown.
  language: string | null;
  durationSeconds: number;
};

// The speech-to-text port (`WHISPER_URL`). It throws `VoiceUnavailable`, never
// anything the server said.
export interface Transcriber {
  transcribe(
    audio: { bytes: Uint8Array; type: string; language?: string },
    signal: AbortSignal,
  ): Promise<Transcript>;
}

// The text-to-speech port (`PIPER_URL`): the installed voices and the audio of
// a text. It throws `VoiceUnavailable`.
export interface Speaker {
  voices(signal: AbortSignal): Promise<Voice[]>;
  speak(
    input: { text: string; voice: string },
    signal: AbortSignal,
  ): Promise<{ stream: ReadableStream<Uint8Array>; type: string }>;
}

// The two servers a request reaches. `createApp` defaults it to `serverVoice`;
// a spec gives its own.
export type VoicePorts = {
  transcriber: Transcriber;
  speaker: Speaker;
  // Who is transcribing: one at a time per member, a few for the server.
  gate: Pick<TranscribeGate, "enter">;
};

const unconfigured = (name: string) => () =>
  Promise.reject(new VoiceUnavailable(`${name} is not configured`));

// What the server has without `WHISPER_URL` and `PIPER_URL`: every call says
// the voice is unavailable, nothing else changes.
export const noVoice: VoicePorts = {
  transcriber: { transcribe: unconfigured("WHISPER_URL") },
  speaker: {
    voices: unconfigured("PIPER_URL"),
    speak: unconfigured("PIPER_URL"),
  },
  gate: new TranscribeGate(1),
};
