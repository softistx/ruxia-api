import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// template that does not exist, is deleted, or is another member's PRIVATE
// one: the three look alike on purpose. `not-owner`: a team template is
// read-only to everybody but its owner.
export const codes = defineCodes("templates", [
  "not-found",
  "not-owner",
  "version-conflict",
  "minor-content",
]);

export const notFound = () =>
  fail("templates.errors.not-found", { status: 404 });

export const notOwner = () =>
  fail("templates.errors.not-owner", { status: 403 });

// The template changed since the client read it: read it again.
export const versionConflict = () =>
  fail("templates.errors.version-conflict", { status: 409 });

// A template's text pairs sexual content with a minor (the legal floor).
export const minorContent = () =>
  fail("templates.errors.minor-content", { status: 422 });
