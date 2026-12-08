import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// draft that does not exist and another member's: drafts are owner-only, so
// the two look alike.
export const codes = defineCodes("studio", [
  "not-found",
  "version-conflict",
  "minor-content",
  "too-many-drafts",
  "unavailable",
  "generation-failed",
]);

export const notFound = () => fail("studio.errors.not-found", { status: 404 });

// The draft changed since the client read it: read it again.
export const versionConflict = () =>
  fail("studio.errors.version-conflict", { status: 409 });

// The brief or a text pairs sexual content with a minor (the legal floor).
export const minorContent = () =>
  fail("studio.errors.minor-content", { status: 422 });

// Past the drafts' limit: when to try again, in seconds and minutes.
export const tooManyDrafts = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("studio.errors.too-many-drafts", {
    status: 429,
    params,
    extensions: params,
  });
};

// No enabled model can write a draft (none set, none enabled).
export const unavailable = () =>
  fail("studio.errors.unavailable", { status: 503 });

// The model gave no usable draft (or the provider failed).
export const generationFailed = () =>
  fail("studio.errors.generation-failed", { status: 502 });

// Counts a generation against the account's limit; a refusal is 429.
export async function limitedGeneration(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyDrafts(error.retryAfter);
    throw error;
  }
}
