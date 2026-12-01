import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";
import { MAX_ARTIFACTS, MAX_VERSIONS } from "./artifacts.rules";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers an
// artifact that does not exist, is another member's, or sits in a conversation
// that is deleted: they look alike on purpose, the admin's included. `too-many`:
// the conversation already holds the most artifacts; `too-many-versions`: the
// artifact already keeps the most versions.
export const codes = defineCodes("artifacts", [
  "not-found",
  "too-many",
  "too-many-versions",
]);

export const artifactNotFound = () =>
  fail("artifacts.errors.not-found", { status: 404 });

export const tooManyArtifacts = () =>
  fail("artifacts.errors.too-many", {
    status: 409,
    params: { max: MAX_ARTIFACTS },
  });

export const tooManyVersions = () =>
  fail("artifacts.errors.too-many-versions", {
    status: 409,
    params: { max: MAX_VERSIONS },
  });
