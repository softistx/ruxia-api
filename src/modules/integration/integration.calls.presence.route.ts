import { responds, unchecked } from "@softistx/alxia";
import {
  RelayEventError,
  type RelayPublicKey,
  verifyRelayEvent,
} from "@softistx/wavix-server";
import type { Base } from "../../http/context";
import type { IntegrationCallsPresence } from "./integration.calls.presence.service";
import { relayEventUnauthorized } from "./integration.errors";

// `POST /integration/relay/events`: the relay's signed session events, beside
// `/graphql`. It reads the raw body (the signature covers its exact bytes),
// checks the Ed25519 signature with the relay's events key(s) and the
// timestamp (300 s), then stores the event. 401
// `integration.errors.relay-event-unauthorized` for a missing header, an
// unknown key, a bad signature, a stale timestamp or a malformed body (the
// reason is logged, never told); 200 once stored, and also for an event it
// ignores or has already seen (the relay then stops retrying). A 5xx makes the
// relay send it again. With no key configured every event is refused.
export function integrationRelayEventsRoute(
  presence: IntegrationCallsPresence,
  keys: readonly RelayPublicKey[],
  warn: (message: string) => void,
) {
  return (app: Base) =>
    app.post(
      "/integration/relay/events",
      responds({ 200: unchecked, 401: unchecked }),
      async ({ request, reply }) => {
        const body = await request.text();
        try {
          if (keys.length === 0) throw new RelayEventError("unknown-key");
          const event = await verifyRelayEvent(body, request.headers, keys);
          await presence.record(event);
          return reply(200, { ok: true });
        } catch (error) {
          if (!(error instanceof RelayEventError)) throw error;
          warn(`relay event refused (${error.reason})`);
          return reply(401, {
            errors: [relayEventUnauthorized().toJSON()],
          });
        }
      },
    );
}
