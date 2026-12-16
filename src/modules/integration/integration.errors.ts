import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `unauthorized`: the
// one answer to a key that is unknown, malformed, revoked, or of a disabled
// app (nothing says which). `scope-denied`: the key lacks the scope the
// operation needs. `app-not-found` and `key-not-found`: no such app or key.
// `scopes-not-allowed`: a key asks for a scope its app does not hold.
// `invalid-namespace`: a namespace outside 1 to 64 of `A-Z a-z 0-9 . _ -`.
// `name-taken`: an app of that name exists. `too-many-requests`: a key past
// its limit. The calls' (`integration.calls.service.ts`): `call-not-found`: no
// such call for the app. `call-ended`: the call is over (410). `not-participant`:
// the person is not listed in the call (403). `invalid-participants`: not 2 to 8
// distinct people with a name (a MEETING). `invalid-class-participants`: not 1
// to 250 distinct people with a name and a HOST (a CLASS, or a roster change
// that breaks it). `not-class-call`: a roster change on a MEETING (409).
// `invalid-call-people`: removing someone the call does not list, or naming a
// person twice or no one. `last-host`: removing the last HOST of a CLASS (409).
// `calls-unavailable`: live media is not
// configured, or the relay refused (503). `invalid-cursor`: a page cursor of
// another list. The conversations' (`integration.messages.service.ts`):
// `conversation-not-found`: no such conversation for the app (or deleted).
// `conversation-closed`: it is closed, no new message (409).
// `not-conversation-participant`: the person is not listed in it (403).
// `participant-not-found`: removing someone it does not list (404).
// `invalid-conversation-participants`: not 2 to 50 distinct people with a
// name and a role, or a change that would leave none. `message-not-found`: no
// such message in the conversation. `invalid-message`: a blank text. The
// webhooks' (`integration.webhook.service.ts`): `invalid-webhook-url`: not an
// https address (http only to a local host outside production), with
// credentials, or a private, loopback, link-local, shared or metadata address
// (400). `webhook-not-configured`: the app has no active webhook
// (none set, or turned off by a 410) (409). `live-unauthorized`: a live stream
// opened with a bad token (401). `relay-event-unauthorized`: a relay session
// event with a missing, unknown, invalid or stale signature (401). The calls'
// chat (`integration.calls.chat.service.ts`): `chat-disabled`: the call was
// made without `chat` (409). `invalid-call-message`: a text that is blank or
// past 2000 characters (400). `call-message-not-found`: no such message in the
// call's chat (404). The machine tokens' (`integration.machine.ts`):
// `invalid-client-id`: a Clavix client id that is blank, past 200 characters
// or holds a space (400). `client-taken`: that client already speaks for
// another app (409).
export const codes = defineCodes("integration", [
  "unauthorized",
  "scope-denied",
  "app-not-found",
  "key-not-found",
  "scopes-not-allowed",
  "invalid-namespace",
  "name-taken",
  "too-many-requests",
  "call-not-found",
  "call-ended",
  "not-participant",
  "invalid-participants",
  "invalid-class-participants",
  "not-class-call",
  "invalid-call-people",
  "last-host",
  "not-host",
  "floor-full",
  "invalid-floor-media",
  "host-has-floor",
  "live-unauthorized",
  "relay-event-unauthorized",
  "calls-unavailable",
  "chat-disabled",
  "invalid-call-message",
  "call-message-not-found",
  "invalid-cursor",
  "conversation-not-found",
  "conversation-closed",
  "not-conversation-participant",
  "participant-not-found",
  "invalid-conversation-participants",
  "message-not-found",
  "invalid-message",
  "invalid-webhook-url",
  "webhook-not-configured",
  "invalid-client-id",
  "client-taken",
]);

export const unauthorized = () =>
  fail("integration.errors.unauthorized", { status: 401 });

export const scopeDenied = () =>
  fail("integration.errors.scope-denied", { status: 403 });

export const appNotFound = () =>
  fail("integration.errors.app-not-found", { status: 404 });

export const keyNotFound = () =>
  fail("integration.errors.key-not-found", { status: 404 });

export const scopesNotAllowed = () =>
  fail("integration.errors.scopes-not-allowed", {
    status: 400,
    field: "scopes",
  });

export const invalidNamespace = () =>
  fail("integration.errors.invalid-namespace", {
    status: 400,
    field: "namespace",
  });

export const nameTaken = () =>
  fail("integration.errors.name-taken", { status: 409, field: "name" });

export const callNotFound = () =>
  fail("integration.errors.call-not-found", { status: 404 });

export const callEnded = () =>
  fail("integration.errors.call-ended", { status: 410 });

export const notParticipant = () =>
  fail("integration.errors.not-participant", { status: 403 });

export const invalidParticipants = () =>
  fail("integration.errors.invalid-participants", {
    status: 400,
    field: "participants",
  });

export const invalidClassParticipants = () =>
  fail("integration.errors.invalid-class-participants", {
    status: 400,
    field: "participants",
  });

export const notClassCall = () =>
  fail("integration.errors.not-class-call", { status: 409 });

export const invalidCallPeople = () =>
  fail("integration.errors.invalid-call-people", {
    status: 400,
    field: "people",
  });

export const lastHost = () =>
  fail("integration.errors.last-host", { status: 409, field: "people" });

export const notHost = () =>
  fail("integration.errors.not-host", { status: 403, field: "by" });

export const floorFull = () =>
  fail("integration.errors.floor-full", { status: 409, field: "to" });

export const invalidFloorMedia = () =>
  fail("integration.errors.invalid-floor-media", {
    status: 400,
    field: "media",
  });

export const hostHasFloor = () =>
  fail("integration.errors.host-has-floor", { status: 409, field: "to" });

export const relayEventUnauthorized = () =>
  fail("integration.errors.relay-event-unauthorized", { status: 401 });

export const liveUnauthorized = () =>
  fail("integration.errors.live-unauthorized", { status: 401 });

export const callsUnavailable = () =>
  fail("integration.errors.calls-unavailable", { status: 503 });

export const chatDisabled = () =>
  fail("integration.errors.chat-disabled", { status: 409 });

export const invalidCallMessage = () =>
  fail("integration.errors.invalid-call-message", {
    status: 400,
    field: "text",
  });

export const callMessageNotFound = () =>
  fail("integration.errors.call-message-not-found", { status: 404 });

export const invalidCursor = () =>
  fail("integration.errors.invalid-cursor", { status: 400, field: "after" });

export const conversationNotFound = () =>
  fail("integration.errors.conversation-not-found", { status: 404 });

export const conversationClosed = () =>
  fail("integration.errors.conversation-closed", { status: 409 });

export const notConversationParticipant = () =>
  fail("integration.errors.not-conversation-participant", { status: 403 });

export const participantNotFound = () =>
  fail("integration.errors.participant-not-found", { status: 404 });

export const invalidConversationParticipants = () =>
  fail("integration.errors.invalid-conversation-participants", {
    status: 400,
    field: "participants",
  });

export const messageNotFound = () =>
  fail("integration.errors.message-not-found", { status: 404 });

export const invalidMessage = () =>
  fail("integration.errors.invalid-message", { status: 400, field: "text" });

export const invalidWebhookUrl = () =>
  fail("integration.errors.invalid-webhook-url", { status: 400, field: "url" });

export const webhookNotConfigured = () =>
  fail("integration.errors.webhook-not-configured", { status: 409 });

export const invalidClientId = () =>
  fail("integration.errors.invalid-client-id", {
    status: 400,
    field: "clientId",
  });

export const clientTaken = () =>
  fail("integration.errors.client-taken", { status: 409, field: "clientId" });

export const tooManyRequests = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("integration.errors.too-many-requests", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a key's request against its limit; a refusal is 429.
export async function limitedKey(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyRequests(error.retryAfter);
    throw error;
  }
}

// The refusal a floor change comes to (`planGrant`'s `refused`).
export const floorRefusal = (
  refused: "not-host" | "not-listed" | "host" | "media" | "full",
) => {
  switch (refused) {
    case "not-host":
      return notHost();
    case "not-listed":
      return notParticipant();
    case "host":
      return hostHasFloor();
    case "media":
      return invalidFloorMedia();
    case "full":
      return floorFull();
  }
};
