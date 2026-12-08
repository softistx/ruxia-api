import type { MediaBucket } from "@softistx/alxia-media";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import type { ConversationsService } from "../conversations";
import type { MessageDocument } from "../conversations/models";
import { VoiceClips } from "./voice.clips.service";
import type { VoicePorts } from "./voice.integrity";
import { VoiceService } from "./voice.service";
import { VoiceSessionsService } from "./voice.sessions.service";
import { SpeechService } from "./voice.speech.service";
import type { WavixPorts } from "./voice.wavix";

// The clips of the media routes, the purge and `transcribe`: one place builds
// them over the app's database and the private bucket.
export const clipsOf = (
  media: MediaBucket,
  warn: (message: string) => void,
  now: () => Date,
) => new VoiceClips(appMongo, media, warn, now);

// The speech to text of one request, over the clips, the voice servers and the
// member's limits.
export function speechToText(deps: {
  clips: VoiceClips;
  voice: VoicePorts;
  throttle: Throttle;
  viewer: Viewer | null;
  signal: AbortSignal;
}) {
  return new VoiceService(
    {
      clips: deps.clips,
      transcriber: deps.voice.transcriber,
      speaker: deps.voice.speaker,
      throttle: deps.throttle,
      gate: deps.voice.gate,
    },
    deps.viewer,
    deps.signal,
  );
}

// What a send hears a voice message with (the attachments' `AudioTranscriber`).
export function audioTranscriber(deps: Parameters<typeof speechToText>[0]) {
  const voice = speechToText(deps);
  return (clip: { bytes: Uint8Array; type: string }) =>
    voice.transcribeAudio(clip);
}

// The voice services of one request: speech to text and text to speech. The
// message is read through the conversations' own `find`.
export function voiceServices(deps: {
  clips: VoiceClips;
  voice: VoicePorts;
  throttle: Throttle;
  messages: { find(id: string): Promise<MessageDocument> };
  conversations: Pick<ConversationsService, "find" | "personaOf">;
  wavix: WavixPorts;
  now: () => Date;
  viewer: Viewer | null;
  signal: AbortSignal;
}) {
  return {
    voice: speechToText(deps),
    sessions: new VoiceSessionsService(
      {
        conversations: deps.conversations,
        wavix: deps.wavix,
        throttle: deps.throttle,
        mongo: appMongo,
        now: deps.now,
      },
      deps.viewer,
      deps.signal,
    ),
    speech: new SpeechService(
      {
        conversations: deps.conversations,
        messages: deps.messages,
        speaker: deps.voice.speaker,
        throttle: deps.throttle,
      },
      deps.viewer,
    ),
  };
}
