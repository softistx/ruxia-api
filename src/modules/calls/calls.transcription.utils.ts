import type { CallTranscriber } from "../voice/voice.wavix";

// How long the API waits on the transcribing agent.
export const TRANSCRIBER_TIMEOUT_MS = 5000;

// Stops an agent's session, best effort: it never throws.
export async function stopTranscriber(
  transcriber: Pick<CallTranscriber, "stop">,
  sessionId: string | null | undefined,
) {
  if (!sessionId) return;
  try {
    await transcriber.stop(
      sessionId,
      AbortSignal.timeout(TRANSCRIBER_TIMEOUT_MS),
    );
  } catch {
    // The agent leaves an empty room by itself.
  }
}

// The fields a transcription holds on its call or room, to unset once it is off.
export const transcriptionUnset = {
  transcriptionBy: "",
  transcribingSince: "",
  transcriberSessionId: "",
} as const;
