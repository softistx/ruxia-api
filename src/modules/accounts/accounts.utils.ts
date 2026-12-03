import { assertFresh, type Clock, JanusError } from "@softistx/janus";
import type { viewerOf } from "../../auth/viewer";
import { fromJanus, stepUpRequired } from "./accounts.errors";

export type Account = Parameters<typeof viewerOf>[0];

// How long a sign-in or a step-up keeps a session "fresh" for the sensitive
// operations, in milliseconds (janus's `assertFresh` takes a number as such).
export const FRESH_FOR_MS = 10 * 60 * 1000;

// Until when a session whose credentials were last presented at
// `authenticatedAt` counts as freshly confirmed
// (`Viewer.sessionConfirmedUntil`); null when no session was read.
export function confirmedUntil(authenticatedAt: Date): Date;
export function confirmedUntil(
  authenticatedAt: Date | null | undefined,
): Date | null;
export function confirmedUntil(authenticatedAt: Date | null | undefined) {
  return authenticatedAt
    ? new Date(authenticatedAt.getTime() + FRESH_FOR_MS)
    : null;
}

// Refuses a viewer whose session proved who it is `FRESH_FOR_MS` ago or more,
// or that has no session read, with `auth.errors.step-up-required` (403).
// Called before any write of a sensitive operation (a second factor, a
// passkey).
export function assertFreshViewer(
  viewer: { id: string; sessionAuthenticatedAt: Date | null },
  clock: Clock,
) {
  if (!viewer.sessionAuthenticatedAt) throw stepUpRequired();
  try {
    assertFresh(
      { authenticatedAt: viewer.sessionAuthenticatedAt, userId: viewer.id },
      FRESH_FOR_MS,
      clock,
    );
  } catch (error) {
    if (error instanceof JanusError) throw fromJanus(error) ?? error;
    throw error;
  }
}

export function reasonOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
