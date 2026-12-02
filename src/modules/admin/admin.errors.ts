import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). The default model
// reuses `models.errors.not-found` and `models.errors.disabled`.
export const codes = defineCodes("admin", ["invalid-cursor"]);

// A cursor that does not belong to the audit log.
export const invalidCursor = () =>
  fail("admin.errors.invalid-cursor", { status: 400 });
