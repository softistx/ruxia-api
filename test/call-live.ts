import { env } from "../src/config/env";
import { localCallLiveEvents } from "../src/modules/integration/integration.calls.live";
import { liveAccessOf } from "../src/modules/integration/integration.calls.live.access";
import type { RelayAdmin } from "../src/modules/integration/integration.calls.relay";

// The live-stream tokens a spec signs and checks, at a fixed address.
export const specLiveAccess = liveAccessOf(env.TOTP_KEYS, "http://api.test");

// A relay that closes nothing: for the specs not about the relay.
export const noRelayAdmin: RelayAdmin = { closeParticipant: async () => 0 };

// A relay that remembers whose sessions it was asked to close.
export function recordingRelay() {
  const closed: { room: string; participant: string }[] = [];
  const relay: RelayAdmin = {
    closeParticipant: async (args) => {
      closed.push(args);
      return 1;
    },
  };
  return { relay, closed };
}

// The live ports of the calls service for a spec not about them: events told
// to nobody, a fixed token address, a relay that closes nothing.
export const quietLive = {
  live: localCallLiveEvents(),
  access: specLiveAccess,
  relay: noRelayAdmin,
  // The relay's session events are off: the first join tells `call.joined`.
  relayEvents: false,
  warn: () => {},
  classMax: 250,
};
