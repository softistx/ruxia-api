import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// generation that does not exist, is deleted, or is another member's: the
// three look alike on purpose. A persona the member may not read is
// `personas.errors.not-found`, and a mature request refused is a
// `personas.errors.*` code too (the gate is the personas').
export const codes = defineCodes("generations", [
  "not-found",
  "invalid-cursor",
  "version-not-found",
  "versions-full",
  "template-not-found",
  "templates-full",
  "mature-into-plain-persona",
]);

// An id that names no generation of the viewer's (or a malformed one).
export const notFound = () =>
  fail("generations.errors.not-found", { status: 404 });

// A cursor that does not belong to this list.
export const invalidCursor = () =>
  fail("generations.errors.invalid-cursor", { status: 400 });

// `versionIndex` names no version of the generation.
export const versionNotFound = () =>
  fail("generations.errors.version-not-found", {
    status: 404,
    field: "versionIndex",
  });

// A generation keeps thirty versions: start a new one to go on.
export const versionsFull = () =>
  fail("generations.errors.versions-full", { status: 409 });

// An id that names no template the viewer may use (a provided one, or their own).
export const templateNotFound = () =>
  fail("generations.errors.template-not-found", { status: 404 });

// A member keeps fifty templates of their own.
export const templatesFull = () =>
  fail("generations.errors.templates-full", { status: 409 });

// A mature text is never put into a persona that is not mature: the flag is
// the member's to set on the persona, never set by an apply.
export const matureIntoPlainPersona = () =>
  fail("generations.errors.mature-into-plain-persona", {
    status: 422,
    field: "personaId",
  });
