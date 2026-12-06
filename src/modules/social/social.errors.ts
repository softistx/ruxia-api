import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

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
