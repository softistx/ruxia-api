import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";
import { CERCLE_CHANNELS_MAX, CERCLE_MEMBERS_MAX } from "./cercles.rules";
import { PINS_MAX } from "./direct.rules";
import { GROUP_MEMBERS_MAX } from "./groups.rules";
import { POLL_OPTIONS_MAX, POLL_OPTIONS_MIN } from "./polls.rules";
import { SCHEDULED_MAX } from "./schedule.rules";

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
  "not-admin",
  "group-full",
  "last-admin",
  "adults-only",
  "invalid-invite",
  "persona-not-allowed",
  "empty-name",
  "cercle-limit",
  "not-moderator",
  "not-owner",
  "cercle-full",
  "suspended",
  "channel-limit",
  "last-channel",
  "invalid-decision",
  "already-reported",
  "ai-unavailable",
  "ai-budget",
  "invalid-language",
  "view-once-gone",
  "poll-closed",
  "invalid-poll",
  "invalid-schedule",
  "schedule-full",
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

// A group action only an admin may do.
export const notAdmin = () => fail("social.errors.not-admin", { status: 403 });

export const groupFull = () =>
  fail("social.errors.group-full", {
    status: 409,
    params: { max: GROUP_MEMBERS_MAX },
  });

// The last admin leaves or steps down before handing the group over.
export const lastAdmin = () =>
  fail("social.errors.last-admin", { status: 409 });

// An 18+ group, and a member who has not confirmed being an adult (to see it,
// join it or be added to it).
export const adultsOnly = () =>
  fail("social.errors.adults-only", { status: 403 });

// An unknown, expired or revoked group invitation: they look alike.
export const invalidInvite = () =>
  fail("social.errors.invalid-invite", { status: 400 });

// A persona the viewer may not invite: not theirs, or a mature one for a group
// that is not 18+.
export const personaNotAllowed = () =>
  fail("social.errors.persona-not-allowed", { status: 403 });

export const emptyName = () =>
  fail("social.errors.empty-name", { status: 422, field: "name" });

// A member who already owns as many Cercles as the administrator allows.
export const cercleLimit = (max: number) =>
  fail("social.errors.cercle-limit", { status: 409, params: { max } });

// A Cercle action only an owner or a moderator may do.
export const notModerator = () =>
  fail("social.errors.not-moderator", { status: 403 });

// A Cercle action only its owner may do.
export const notOwner = () => fail("social.errors.not-owner", { status: 403 });

export const cercleFull = () =>
  fail("social.errors.cercle-full", {
    status: 409,
    params: { max: CERCLE_MEMBERS_MAX },
  });

// A member a decision suspended from the Cercle, who tries to join it again.
export const suspended = () => fail("social.errors.suspended", { status: 403 });

export const channelLimit = () =>
  fail("social.errors.channel-limit", {
    status: 409,
    params: { max: CERCLE_CHANNELS_MAX },
  });

// The last channel of a Cercle cannot be deleted.
export const lastChannel = () =>
  fail("social.errors.last-channel", { status: 409 });

// A decision that does not fit what the report names.
export const invalidDecision = () =>
  fail("social.errors.invalid-decision", { status: 409 });

// The viewer already has an open report on the same target.
export const alreadyReported = () =>
  fail("social.errors.already-reported", { status: 409 });

// An AI helper with no model to run it: none enabled and online, or only
// Claude and the space is 18+.
export const aiUnavailable = () =>
  fail("social.errors.ai-unavailable", { status: 503 });
// An AI helper past the requester's monthly budget.
export const aiBudget = () => fail("social.errors.ai-budget", { status: 402 });
// A language that is not a language tag.
export const invalidLanguage = () =>
  fail("social.errors.invalid-language", { status: 422, field: "language" });

// A view-once message the viewer already opened, or one that is not theirs to
// open.
export const viewOnceGone = () =>
  fail("social.errors.view-once-gone", { status: 410 });
// A vote on a poll that closed.
export const pollClosed = () =>
  fail("social.errors.poll-closed", { status: 409 });
// A poll with no question, too few or too many options, or an unknown option.
export const invalidPoll = () =>
  fail("social.errors.invalid-poll", {
    status: 422,
    params: { min: POLL_OPTIONS_MIN, max: POLL_OPTIONS_MAX },
  });
// A send time too soon, too far, or a text that is empty or too long.
export const invalidSchedule = () =>
  fail("social.errors.invalid-schedule", { status: 422, field: "sendAt" });
// The member already has the most scheduled messages waiting.
export const scheduleFull = () =>
  fail("social.errors.schedule-full", {
    status: 409,
    params: { max: SCHEDULED_MAX },
  });
