import { liveAccessOf } from "../modules/integration/integration.calls.live.access";
import {
  loggingRelayAdmin,
  type RelayAdmin,
} from "../modules/integration/integration.calls.relay";
import { env } from "./env";

// Signs and verifies the live-stream tokens; the stream's address is
// `INTEGRATION_LIVE_ORIGIN` (this API's public origin), or the local one in development.
export const serverLiveAccess = liveAccessOf(
  env.TOTP_KEYS,
  env.INTEGRATION_LIVE_ORIGIN ?? `http://localhost:${env.PORT}`,
);

// Temporary, until the relay can close a participant's sessions: it only
// logs. The relay's operations listener is `WAVIX_RELAY_ADMIN_URL`, unset by
// default; an adapter over it replaces this one once the relay publishes it.
export const serverRelayAdmin: RelayAdmin = loggingRelayAdmin((message) =>
  console.warn(message),
);
