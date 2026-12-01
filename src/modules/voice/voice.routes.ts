import { responds, unchecked } from "@softistx/alxia";
import type { GraphQLError } from "graphql";
import type { Viewer } from "../../auth/viewer";
import type { Base } from "../../http/context";
import { clientHeader } from "../../http/csrf";
import { allowSlow, SLOW_SECONDS } from "../../http/timeout";
import { fail } from "../../shared/errors";
import type { SpeechService } from "./voice.speech.service";

// `GET /speech/:messageId`: the audio of a message read aloud, beside
// `/graphql` (a browser's audio element cannot send a GraphQL query). The same
// viewer and client header as the other transports; refusals are the API's
// JSON, `{ errors: [..] }`:
//
// 1. 403 `auth.errors.client-header-required`: no client header;
// 2. 401 `auth.errors.unauthenticated`: no viewer;
// 3. 403 `auth.errors.forbidden`: a viewer with no role;
// 4. the service's: 404 `conversations.errors.message-not-found` (an unknown
//    message, another member's, the admin's and one of a deleted conversation
//    look alike), 409/413/422/429/503 `voice.errors.*`.
//
// The answer is the voice server's audio, streamed, never stored, with
// `Cache-Control: private, no-store`.
export function speechRoute(
  speechFor: (
    viewer: Viewer,
    request: Request,
    ip: string | undefined,
  ) => SpeechService,
) {
  return (app: Base) =>
    app.get(
      "/speech/:messageId",
      responds({
        200: unchecked,
        401: unchecked,
        403: unchecked,
        404: unchecked,
        409: unchecked,
        413: unchecked,
        422: unchecked,
        429: unchecked,
        503: unchecked,
      }),
      async ({ request, params, viewer, ip, reply, set }) => {
        if (!request.headers.get(clientHeader)?.trim()) {
          return reply(403, {
            errors: [
              fail("auth.errors.client-header-required", {
                params: { header: clientHeader },
                status: 403,
              }).toJSON(),
            ],
          });
        }
        if (!viewer) {
          return reply(401, {
            errors: [
              fail("auth.errors.unauthenticated", { status: 401 }).toJSON(),
            ],
          });
        }
        if (viewer.role === null) {
          return reply(403, {
            errors: [fail("auth.errors.forbidden", { status: 403 }).toJSON()],
          });
        }
        allowSlow(request, SLOW_SECONDS);
        try {
          const speech = await speechFor(viewer, request, ip).speak(
            params.messageId,
            request.signal,
          );
          set.headers.set("content-type", speech.type);
          set.headers.set("cache-control", "private, no-store");
          return reply(200, speech.stream);
        } catch (error) {
          const refusal = refusalOf(error);
          if (refusal === undefined) throw error;
          return reply(refusal.status, { errors: [refusal.error.toJSON()] });
        }
      },
    );
}

type Status = 404 | 409 | 413 | 422 | 429 | 503;
const statuses: readonly number[] = [404, 409, 413, 422, 429, 503];

// A coded refusal of the service and its status; anything else is not ours to
// word.
function refusalOf(error: unknown) {
  const status = (error as GraphQLError | undefined)?.extensions?.["http"] as
    | { status?: number }
    | undefined;
  if (
    !(error instanceof Object && "toJSON" in error) ||
    status?.status === undefined ||
    !statuses.includes(status.status)
  ) {
    return undefined;
  }
  return { status: status.status as Status, error: error as GraphQLError };
}
