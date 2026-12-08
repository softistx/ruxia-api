import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";
import { MAX_ATTACHED as MAX_SKILLS } from "../skills/skills.rules";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// persona that does not exist, is deleted, or is another member's PRIVATE one:
// the three look alike on purpose. `not-owner`: a team persona is read-only to
// everybody but its owner.
export const codes = defineCodes("personas", [
  "not-found",
  "not-owner",
  "model-unavailable",
  "model-usage-mismatch",
  "assistant-not-adult",
  "assistant-no-age",
  "assistant-no-relationship",
  "version-conflict",
  "invalid-cursor",
  "mature-age-required",
  "mature-not-allowed",
  "adult-not-confirmed",
  "mature-model-filtered",
  "mature-play-mode",
  "minor-content",
  "gallery-full",
  "gallery-item-not-found",
  "too-many-drafts",
  "draft-unavailable",
  "draft-failed",
  "too-many-skills",
]);

// An id that names no persona the viewer may read (or a malformed one).
export const notFound = () =>
  fail("personas.errors.not-found", { status: 404 });

// A persona the viewer may read but not change.
export const notOwner = () =>
  fail("personas.errors.not-owner", { status: 403 });

// `defaultModelId` names no model, or one an administrator has not enabled. An
// Ollama model that is merely offline is accepted.
export const modelUnavailable = () =>
  fail("personas.errors.model-unavailable", {
    status: 409,
    field: "defaultModelId",
  });

// The persona changed since the client read it: read it again.
export const versionConflict = () =>
  fail("personas.errors.version-conflict", { status: 409 });

// A cursor that does not belong to this list.
export const invalidCursor = () =>
  fail("personas.errors.invalid-cursor", { status: 400 });

// A mature persona needs an age of 18 or more.
export const matureAgeRequired = () =>
  fail("personas.errors.mature-age-required", {
    status: 422,
    field: "age",
  });

// The team's administrators do not allow mature personas.
export const matureNotAllowed = () =>
  fail("personas.errors.mature-not-allowed", { status: 403 });

// The member has not confirmed being 18 or older (`confirmAdult`).
export const adultNotConfirmed = () =>
  fail("personas.errors.adult-not-confirmed", { status: 403 });

// The model an administrator set to the other space (a COMPANION model for an
// assistant, an ASSISTANT model for a companion).
export const modelUsageMismatch = () =>
  fail("personas.errors.model-usage-mismatch", {
    status: 409,
    field: "defaultModelId",
  });

// A mature persona only accepts a model an administrator marked unfiltered.
export const matureModelFiltered = () =>
  fail("personas.errors.mature-model-filtered", {
    status: 409,
    field: "defaultModelId",
  });

// A gallery holds at most twelve pictures: adding the batch would pass it (none
// of it is added).
export const galleryFull = () =>
  fail("personas.errors.gallery-full", { status: 409, field: "items" });

// An id that names no picture of the persona's gallery.
export const galleryItemNotFound = () =>
  fail("personas.errors.gallery-item-not-found", { status: 404 });

// "Mode Play" (the Play Store app, `x-ruxia-mode: play`) never opens, makes or
// copies a mature persona.
export const maturePlayMode = () =>
  fail("personas.errors.mature-play-mode", { status: 403 });

// A persona's text pairs sexual content with a minor: refused whatever the
// persona's flags (the legal floor).
export const minorContent = () =>
  fail("personas.errors.minor-content", { status: 422 });

// Past the persona drafts' limit: when to try again, in seconds and minutes.
export const tooManyDrafts = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("personas.errors.too-many-drafts", {
    status: 429,
    params,
    extensions: params,
  });
};

// No enabled model can write a draft (none set, none unfiltered and local).
export const draftUnavailable = () =>
  fail("personas.errors.draft-unavailable", { status: 503 });

// The model gave no usable draft, twice (or the provider failed).
export const draftFailed = () =>
  fail("personas.errors.draft-failed", { status: 502 });

// Counts a draft against the account's limit; a refusal is 429.
export async function limitedDraft(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyDrafts(error.retryAfter);
    throw error;
  }
}

// The assistant already carries the most skills it may (10).
export const tooManySkills = () =>
  fail("personas.errors.too-many-skills", {
    status: 409,
    params: { max: MAX_SKILLS },
  });
