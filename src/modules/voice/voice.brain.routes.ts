import { responds, unchecked } from "@softistx/alxia";
import type { GraphQLError } from "graphql";
import type { BrainCredential } from "../../config/voice-brain";
import type { Base } from "../../http/context";
import { fail } from "../../shared/errors";
import { brainEvents } from "./voice.brain.rules";
import type { BrainService } from "./voice.brain.service";
import { voiceUnavailable } from "./voice.errors";

// What answers the agent's turns.
export interface Brain<Turn> {
  begin(body: unknown): Promise<{ turn: Turn } | { refused: string }>;
  stream(turn: Turn, signal: AbortSignal): ReturnType<BrainService["stream"]>;
}

// `POST /voice/brain`: the Wavix voice agent's brain, beside `/graphql`. The
// agent posts a spoken turn `{ session, room, turn, language, text,
// interrupted? }` (`room` is the conversation's id) and reads the persona's
// answer as `text/event-stream`: `delta` events (`{ text }`), then `done`, or
// `error` (`{ code }`). It is the same run the member's own stream follows;
// the agent aborting the request (the member talked over the reply) stops it
// and keeps the text written so far. Not a browser's route: no client header
// or session, the agent's bearer secret instead. Refusals are the API's JSON,
// `{ errors: [..] }`:
//
// 1. 503 `voice.errors.unavailable`: no `WAVIX_AGENT_SECRET_FILE`;
// 2. 401 `auth.errors.unauthenticated`: no bearer, or not the secret;
// 3. 400 `validation.errors.invalid-input`: not a turn;
// 4. 404 `conversations.errors.not-found`: no such conversation, a deleted
//    one, or one the session was not started for (all look alike).
//
// In a call's room (`c-<id>`, `r-<id>`) the body also says who spoke, and the
// call's assistant answers: a session the call does not hold is the 404, and a
// turn it may not answer is a bare `done`.
//
// A refusal of the send itself (a limit, a budget) is the stream's `error`.
export function brainRoute<Turn>(
  credential: BrainCredential | undefined,
  brain: Brain<Turn>,
) {
  return (app: Base) =>
    app.post(
      "/voice/brain",
      responds({
        200: brainEvents,
        400: unchecked,
        401: unchecked,
        404: unchecked,
        503: unchecked,
      }),
      async ({ request, reply }) => {
        if (credential === undefined)
          return reply(503, { errors: [voiceUnavailable().toJSON()] });
        const bearer = /^Bearer (\S+)$/.exec(
          request.headers.get("authorization") ?? "",
        )?.[1];
        if (bearer === undefined || !credential.accepts(bearer)) {
          return reply(401, {
            errors: [
              fail("auth.errors.unauthenticated", { status: 401 }).toJSON(),
            ],
          });
        }
        const body: unknown = await request.json().catch(() => undefined);
        try {
          const begun = await brain.begin(body);
          if ("refused" in begun) {
            return reply(
              200,
              (async function* () {
                yield brainEvents.event("error", { code: begun.refused });
              })(),
            );
          }
          return reply(200, brain.stream(begun.turn, request.signal));
        } catch (error) {
          const code = (error as GraphQLError).extensions?.["code"];
          if (code === "validation.errors.invalid-input") {
            return reply(400, { errors: [(error as GraphQLError).toJSON()] });
          }
          if (code === "conversations.errors.not-found") {
            return reply(404, { errors: [(error as GraphQLError).toJSON()] });
          }
          throw error;
        }
      },
    );
}
