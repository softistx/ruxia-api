import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found`: no such
// call for the member, or no friend to call (a stranger, a blocked pair, the
// member themselves). `busy`: a party is already in a ringing or active call.
// `not-ringing`: the call is no longer ringing, or is not the member's to
// answer. `not-active`: the call is not in progress yet. `ended`: the call is
// over. `invalid-cursor`: a page cursor of another list. `too-many-starts`:
// more than 10 calls started in a minute. `unavailable`: live media is not configured (no relay or key), or the
// relay refused.
export const codes = defineCodes("calls", [
  "not-found",
  "busy",
  "not-ringing",
  "not-active",
  "ended",
  "invalid-cursor",
  "too-many-starts",
  "unavailable",
]);

export const callNotFound = () =>
  fail("calls.errors.not-found", { status: 404 });

export const callBusy = () => fail("calls.errors.busy", { status: 409 });

export const callNotRinging = () =>
  fail("calls.errors.not-ringing", { status: 409 });

export const callNotActive = () =>
  fail("calls.errors.not-active", { status: 409 });

export const callEnded = () => fail("calls.errors.ended", { status: 410 });

export const callsUnavailable = () =>
  fail("calls.errors.unavailable", { status: 503 });

// A cursor that does not belong to the calls list.
export const callsInvalidCursor = () =>
  fail("calls.errors.invalid-cursor", { status: 400 });

// Past the limit of call starts: when to try again.
export const tooManyStarts = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("calls.errors.too-many-starts", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a call start against the account's limit; a refusal is 429.
export async function limitedStart(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyStarts(error.retryAfter);
    throw error;
  }
}
