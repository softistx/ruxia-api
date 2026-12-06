import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `push-unavailable`: no
// VAPID key file is mounted (503); `invalid-subscription`: the browser's
// subscription is malformed or points at a host that is not a push service
// (400); `channel-locked`: a choice the app does not let a member change (409).
export const codes = defineCodes("notifications", [
  "push-unavailable",
  "invalid-subscription",
  "channel-locked",
  "unknown-type",
]);

export const pushUnavailable = () =>
  fail("notifications.errors.push-unavailable", { status: 503 });

export const invalidSubscription = () =>
  fail("notifications.errors.invalid-subscription", {
    status: 400,
    field: "endpoint",
  });

export const channelLocked = () =>
  fail("notifications.errors.channel-locked", { status: 409 });

export const unknownType = () =>
  fail("notifications.errors.unknown-type", { status: 400 });
