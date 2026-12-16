import { eventStream, responds, unchecked } from "@softistx/alxia";
import { GraphQLError } from "graphql";
import type { Base } from "../../http/context";
import { callLiveEventSchema } from "./integration.calls.live";
import type { IntegrationCallsLive } from "./integration.calls.live.service";

const bearerOf = (header: string | null) => {
  const [scheme, token] = (header ?? "").split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : "";
};

// `GET /integration/calls/:callId/live`: the Server-Sent Events of one class
// call for one participant (beside `/graphql`). It is reached with the call's
// `live.token` as a bearer (a short-lived signed token, never a cookie), so it
// needs no client header: nothing ambient is sent. A refusal is the API's
// JSON: 401 `integration.errors.live-unauthorized`.
export function integrationCallLiveRoute(live: IntegrationCallsLive) {
  return (app: Base) =>
    app.get(
      "/integration/calls/:callId/live",
      responds({
        200: eventStream(callLiveEventSchema),
        401: unchecked,
      }),
      async ({ request, params, reply }) => {
        try {
          const stream = await live.open(
            bearerOf(request.headers.get("authorization")),
            params.callId,
            request.signal,
          );
          return reply(200, stream);
        } catch (error) {
          if (error instanceof GraphQLError) {
            return reply(401, { errors: [error.toJSON()] });
          }
          throw error;
        }
      },
    );
}
