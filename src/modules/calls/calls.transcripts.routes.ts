import { responds, unchecked } from "@softistx/alxia";
import type { GraphQLError } from "graphql";
import type { BrainCredential } from "../../config/voice-brain";
import type { Base } from "../../http/context";
import { fail } from "../../shared/errors";
import { voiceUnavailable } from "../voice/voice.errors";
import type { CallTranscriptsService } from "./calls.transcripts.service";

const STATUS: Record<string, 400 | 404> = {
  "validation.errors.invalid-input": 400,
  "calls.errors.not-found": 404,
};

// `POST /calls/transcripts`: where the transcribing agent posts one sentence,
// behind the same bearer secret as `/voice/brain`. It is for the internal
// voice network only: the public proxy does not forward it.
//
// 200 `{id}` kept (or already kept), 204 dropped (the call's transcript is
// full); 503 no secret, 401 not the secret, 400 not a sentence, 404 no such
// call being transcribed by that session.
export function transcriptsRoute(
  credential: BrainCredential | undefined,
  transcripts: CallTranscriptsService,
) {
  return (app: Base) =>
    app.post(
      "/calls/transcripts",
      responds({
        200: unchecked,
        204: unchecked,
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
          const kept = await transcripts.ingest(body);
          if ("dropped" in kept) return reply(204, null);
          return reply(200, kept);
        } catch (error) {
          const code = String((error as GraphQLError).extensions?.["code"]);
          const status = STATUS[code];
          if (status === undefined) throw error;
          return reply(status, { errors: [(error as GraphQLError).toJSON()] });
        }
      },
    );
}
