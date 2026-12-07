import { z } from "zod";

// The voice servers' variables, spread into the environment (src/config/env.ts).
export const voiceEnv = {
  // WHISPER_URL: the Whisper server that transcribes a member's recordings
  // (an OpenAI-compatible `/v1/audio/transcriptions`, `deploy/docker-compose.yaml`), e.g.
  // http://ruxia-whisper:8000. Unset, `transcribe` answers
  // `voice.errors.unavailable` (src/modules/voice).
  WHISPER_URL: z
    .string()
    .transform((value) => value || undefined)
    .pipe(z.url({ protocol: /^https?$/ }).optional())
    .optional(),
  // WHISPER_MODEL: the model name sent with every transcription.
  WHISPER_MODEL: z
    .string()
    .max(200)
    .default("")
    .transform((value) => value || "Systran/faster-whisper-small"),
  // PIPER_URL: the Piper server that reads messages aloud (`deploy/piper`),
  // e.g. http://ruxia-piper:5000. Unset, `GET /speech/:messageId` and
  // `voices` answer `voice.errors.unavailable`.
  PIPER_URL: z
    .string()
    .transform((value) => value || undefined)
    .pipe(z.url({ protocol: /^https?$/ }).optional())
    .optional(),
  // WAVIX_BRAIN_SECRET_FILE: the file (mode 0600) holding the bearer secret
  // the Wavix voice agent presents to `POST /voice/brain`, which answers a
  // spoken turn as the persona. Unset, the route answers
  // `voice.errors.unavailable` (503). Never an environment value.
  WAVIX_BRAIN_SECRET_FILE: z
    .string()
    .transform((value) => value || undefined)
    .pipe(z.string().max(500).optional())
    .optional(),
};
