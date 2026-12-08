import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// skill that does not exist, is deleted, or is another member's PRIVATE one:
// the three look alike on purpose. `not-owner`: a team skill is read-only to
// everybody but its owner.
export const codes = defineCodes("skills", [
  "not-found",
  "not-owner",
  "version-conflict",
  "minor-content",
]);

export const notFound = () => fail("skills.errors.not-found", { status: 404 });

export const notOwner = () => fail("skills.errors.not-owner", { status: 403 });

// The skill changed since the client read it: read it again.
export const versionConflict = () =>
  fail("skills.errors.version-conflict", { status: 409 });

// A skill's text pairs sexual content with a minor (the legal floor).
export const minorContent = () =>
  fail("skills.errors.minor-content", { status: 422 });
