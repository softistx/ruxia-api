import { liveAccessOf } from "../modules/integration/integration.calls.live.access";
import { relayEventKeysOf } from "../modules/integration/integration.calls.presence.keys";
import {
  loggingRelayAdmin,
  type RelayAdmin,
  relayAdminOf,
} from "../modules/integration/integration.calls.relay";
import { env } from "./env";
import { serverWavixMinter } from "./wavix";

// Signs and verifies the live-stream tokens; the stream's address is
// `INTEGRATION_LIVE_ORIGIN` (this API's public origin), or the local one in development.
export const serverLiveAccess = liveAccessOf(
  env.TOTP_KEYS,
  env.INTEGRATION_LIVE_ORIGIN ?? `http://localhost:${env.PORT}`,
);

// The relay's operations listener (`WAVIX_RELAY_ADMIN_URL`) closes a
// participant's sessions with an admin token the wavix minter signs. With the
// listener or the minter unset, it only logs.
export const serverRelayAdmin: RelayAdmin =
  env.WAVIX_RELAY_ADMIN_URL !== undefined && serverWavixMinter !== null
    ? relayAdminOf({
        minter: serverWavixMinter,
        relayUrl: env.WAVIX_RELAY_ADMIN_URL,
        log: (message) => console.warn(message),
      })
    : loggingRelayAdmin((message) => console.warn(message));

// The relay's events public key(s), from `WAVIX_RELAY_EVENTS_KEYS`.
export const serverRelayEventKeys = relayEventKeysOf(
  env.WAVIX_RELAY_EVENTS_KEYS,
);
