import { z } from "zod";

const unsetIfEmpty = z
  .string()
  .transform((value) => value || undefined)
  .pipe(z.string().optional())
  .optional();

const httpUrl = z
  .string()
  .transform((value) => value || undefined)
  .pipe(z.url({ protocol: /^https?$/ }).optional())
  .optional();

// The live voice agent's variables (Wavix: a relay, an agent, a signing key),
// spread into the environment (src/config/env.ts). All optional: with any of
// them unset, `startVoiceSession` answers `voice.errors.unavailable` and
// nothing else changes.
export const wavixEnv = {
  // WAVIX_KEY_FILE: the Ed25519 private key (a JWK, mode 0600, owned by the
  // app's uid, a mounted secret, never committed) the session tokens are
  // signed with. Checked at start.
  WAVIX_KEY_FILE: unsetIfEmpty,
  // WAVIX_KEY_ID: the key id the relay's JWKS lists the public key under.
  WAVIX_KEY_ID: z
    .string()
    .max(64)
    .default("")
    .transform((v) => v || "main"),
  // WAVIX_APP: the application id the relay knows this app by (the token's
  // issuer and the second segment of the relay path).
  WAVIX_APP: z
    .string()
    .max(64)
    .default("")
    .transform((v) => v || "ruxia"),
  // WAVIX_RELAY_URL: the relay's public origin the browser dials, e.g.
  // https://relay.example.com (also the tokens' audience).
  WAVIX_RELAY_URL: httpUrl,
  // WAVIX_RELAY_ADMIN_URL: the relay's operations listener, separate from its
  // public address (e.g. http://wavix-relay:7452), reached from the server only.
  // Unset by default: the sessions of a person removed from a class are then
  // not closed (their token lapses on its own).
  WAVIX_RELAY_ADMIN_URL: httpUrl,
  // WAVIX_RELAY_EVENTS_KEYS: the public key(s) the relay signs its session
  // events with (`POST /integration/relay/events`): the base64url `x` of the
  // Ed25519 key, or `kid:x` entries separated by commas (several during a
  // rotation; the relay's `wavix-key-id` header picks one). A public key, not a
  // secret. Unset by default: every relay event is then refused, and
  // `call.joined` stays a person's first join.
  WAVIX_RELAY_EVENTS_KEYS: unsetIfEmpty,
  // WAVIX_AGENT_URL: the agent's control API, reached from the server only,
  // e.g. http://ruxia-wavix-agent:7451.
  WAVIX_AGENT_URL: httpUrl,
  // WAVIX_AGENT_SECRET_FILE: the bearer secret of the agent's control API (a
  // mounted secret, mode 0600, owned by the app's uid).
  WAVIX_AGENT_SECRET_FILE: unsetIfEmpty,
  // WAVIX_BRAIN: the name the agent was started with for this app's brain
  // endpoint (`--brain <name>=<url>`).
  WAVIX_BRAIN: z
    .string()
    .max(64)
    .default("")
    .transform((v) => v || "main"),
};
