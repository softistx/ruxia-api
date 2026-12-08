import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found`: no such
// call for the member, or no friend to call (a stranger, a blocked pair, the
// member themselves). `busy`: a party is already in a ringing or active call.
// `not-ringing`: the call is no longer ringing, or is not the member's to
// answer. `not-active`: the call is not in progress yet. `ended`: the call is
// over. `unavailable`: live media is not configured (no relay or key), or the
// relay refused.
export const codes = defineCodes("calls", [
  "not-found",
  "busy",
  "not-ringing",
  "not-active",
  "ended",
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
