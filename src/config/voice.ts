import type { VoicePorts } from "../modules/voice";
import {
  MAX_PARALLEL_TRANSCRIPTIONS,
  noVoice,
  piperSpeaker,
  TranscribeGate,
  whisperTranscriber,
} from "../modules/voice";
import { env } from "./env";

// The voice servers of `WHISPER_URL` and `PIPER_URL` (deploy/docker-compose):
// each one that is unset answers `voice.errors.unavailable`, nothing else
// changes.
export const serverVoice: VoicePorts = {
  transcriber:
    env.WHISPER_URL === undefined
      ? noVoice.transcriber
      : whisperTranscriber({
          baseUrl: env.WHISPER_URL,
          model: env.WHISPER_MODEL,
        }),
  speaker:
    env.PIPER_URL === undefined
      ? noVoice.speaker
      : piperSpeaker({ baseUrl: env.PIPER_URL }),
  gate: new TranscribeGate(MAX_PARALLEL_TRANSCRIPTIONS),
};
