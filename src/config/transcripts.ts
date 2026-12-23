import { sealerFor } from "@softistx/janus";
import { env } from "./env";

// The text of a call's transcript is sealed at rest, under its own purpose,
// with the same keys as direct messages (`TOTP_KEYS`). The sentence's id is
// the sealed value's context.
export const CALL_TRANSCRIPT_PURPOSE = "ruxia/call-transcript";
export const transcriptSealer = sealerFor(
  env.TOTP_KEYS,
  CALL_TRANSCRIPT_PURPOSE,
);

// What is said to and by a call's assistant, sealed under its own purpose.
export const assistantTurnSealer = sealerFor(
  env.TOTP_KEYS,
  "ruxia/call-assistant-turn",
);
