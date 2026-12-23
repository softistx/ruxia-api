import { clavixWebhookRoute } from "@softistx/alxia-clavix/webhooks";
import { serverClavixWebhooks } from "../config/clavix-webhooks";
import { appMongo } from "../config/db";
import type { Base } from "../http/context";
import { runEvents } from "../modules/conversations";
import { integrationCallLiveRoute } from "../modules/integration/integration.calls.live.route";
import { IntegrationCallsLive } from "../modules/integration/integration.calls.live.service";
import { integrationRelayEventsRoute } from "../modules/integration/integration.calls.presence.route";
import { IntegrationCallsPresence } from "../modules/integration/integration.calls.presence.service";
import { directEventsRoute, PRESENCE_TOUCH_MS } from "../modules/social";
import type { AppOptions } from "./options";
import type { AppPorts } from "./ports";
import type { ServicesOf } from "./services";

// The routes beside /graphql that carry events: Clavix's, the runs', the
// direct messages', the integration calls' and the relay's.
export function liveRoutes(
  app: Base,
  options: AppOptions,
  ports: AppPorts,
  servicesOf: ServicesOf,
) {
  const {
    clavixProfiles,
    runtime,
    heartbeatMs,
    callLiveEvents,
    liveAccess,
    webhookEvents,
    relayEventKeys,
  } = ports;
  const webhooks =
    options.clavixWebhooks ??
    serverClavixWebhooks({
      profiles: clavixProfiles,
      isMember: async (sub) =>
        (await appMongo.db.members.count({
          _id: sub,
          movedTo: { $exists: false },
        })) > 0,
    });
  return (
    app
      // Clavix's signed profile events: its own signature, no access token.
      .plugin(clavixWebhookRoute(webhooks))
      // The answers being written, beside /graphql: the same viewer and client
      // header, the events of a run a client follows and resumes.
      .plugin(runEvents(runtime, heartbeatMs))
      // The live events of the direct messages (typing, presence, new
      // messages), one stream per member, beside /graphql.
      .plugin(
        directEventsRoute((viewer, request, ip) => {
          const social = servicesOf(viewer, request, ip);
          return { presence: social.presence, events: social.directEvents };
        }, PRESENCE_TOUCH_MS),
      )
      // The live events of an integration call, one stream per participant, read
      // with the call's live token.
      .plugin(
        integrationCallLiveRoute(
          new IntegrationCallsLive({
            mongo: appMongo,
            events: callLiveEvents,
            access: liveAccess,
          }),
        ),
      )
      // The relay's signed session events (joined, left), stored as the call's
      // attendance and told to the consumer app.
      .plugin(
        integrationRelayEventsRoute(
          new IntegrationCallsPresence({
            mongo: appMongo,
            events: webhookEvents,
            live: callLiveEvents,
            warn: (message) => console.warn(message),
          }),
          relayEventKeys,
          (message) => console.warn(message),
        ),
      )
  );
}
