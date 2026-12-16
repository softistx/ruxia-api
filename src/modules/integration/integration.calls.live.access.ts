import { signToken, verifyToken } from "@softistx/janus";
import { z } from "zod";

export const LIVE_TOKEN_PURPOSE = "integration-call-live";
// How long a live token admits a new stream: a reconnection joins again.
export const LIVE_TOKEN_SECONDS = 10 * 60;

// What a live token says: the app, the call and the participant's relay id.
export const liveClaims = z.object({
  app: z.string().min(1),
  call: z.string().min(1),
  key: z.string().min(1),
});
export type LiveClaims = z.infer<typeof liveClaims>;

type Keys = Parameters<typeof signToken>[0];

// How a participant reaches a call's live stream: a short-lived signed token
// scoped to (app, call, participant), and the address it is used at.
export interface LiveAccess {
  seconds: number;
  sign(claims: LiveClaims): string;
  verify(token: string): LiveClaims | null;
  url(callId: string): string;
}

// Signed with the second factor's keys under a purpose of its own, so no other
// token verifies as a live token.
export function liveAccessOf(keys: Keys, origin: string): LiveAccess {
  return {
    seconds: LIVE_TOKEN_SECONDS,
    sign: (claims) =>
      signToken(keys, LIVE_TOKEN_PURPOSE, claims, {
        expiresIn: `${LIVE_TOKEN_SECONDS}s`,
      }),
    verify(token) {
      const verified = verifyToken<unknown>(keys, LIVE_TOKEN_PURPOSE, token);
      const parsed = liveClaims.safeParse(verified?.payload);
      return parsed.success ? parsed.data : null;
    },
    url: (callId) => `${origin}/integration/calls/${callId}/live`,
  };
}
