import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";
import { PINS_MAX } from "./direct.rules";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers an
// unknown pseudo, a member who blocked the viewer (or whom the viewer blocked)
// and an id that is not the viewer's to answer: they look alike on purpose.
export const codes = defineCodes("social", [
  "not-found",
  "profile-required",
  "handle-taken",
  "handle-too-soon",
  "already-friends",
  "self",
  "invalid-link",
  "too-many-actions",
  "invalid-cursor",
  "not-friends",
  "message-not-found",
  "empty-message",
  "invalid-emoji",
  "not-editable",
  "pins-full",
  "voice-unavailable",
]);

export const notFound = () => fail("social.errors.not-found", { status: 404 });

// A social action before the member chose a pseudo.
export const profileRequired = () =>
  fail("social.errors.profile-required", { status: 409 });

export const handleTaken = () =>
  fail("social.errors.handle-taken", { status: 409, field: "handle" });

// The pseudo changed less than 30 days ago.
export const handleTooSoon = (days: number) =>
  fail("social.errors.handle-too-soon", {
    status: 409,
    field: "handle",
    params: { days },
  });

export const alreadyFriends = () =>
  fail("social.errors.already-friends", { status: 409 });

// A request, a block or a link aimed at oneself.
export const self = () => fail("social.errors.self", { status: 400 });

// An unknown, expired or blocked friend link: they look alike.
export const invalidLink = () =>
  fail("social.errors.invalid-link", { status: 400 });

export const invalidCursor = () =>
  fail("social.errors.invalid-cursor", { status: 400 });

// Past the limit of friend requests and invitations: when to try again.
export const tooManyActions = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("social.errors.too-many-actions", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a social action against the account's limit; a refusal is 429.
export async function limitedSocial(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyActions(error.retryAfter);
    throw error;
  }
}

// A direct message to someone who is not (or no longer) a friend, or who
// blocked the viewer: they look alike.
export const notFriends = () =>
  fail("social.errors.not-friends", { status: 403 });

export const messageNotFound = () =>
  fail("social.errors.message-not-found", { status: 404 });

export const emptyMessage = () =>
  fail("social.errors.empty-message", { status: 422, field: "body" });

export const invalidEmoji = () =>
  fail("social.errors.invalid-emoji", { status: 422, field: "emoji" });

// Editing a message that is not the viewer's, deleted or a voice message.
export const notEditable = () =>
  fail("social.errors.not-editable", { status: 409 });

export const pinsFull = () =>
  fail("social.errors.pins-full", { status: 409, params: { max: PINS_MAX } });

// A voice message whose clip is unknown, too long or not the viewer's.
export const voiceUnavailable = () =>
  fail("social.errors.voice-unavailable", { status: 422 });
