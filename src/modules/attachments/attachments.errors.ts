import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";
import type { PdfRefusal } from "./attachments.pdf";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers an
// attachment that does not exist or is another member's, the admin's
// included. `not-attachable` is a field issue (`attachmentIds.<i>`).
export const codes = defineCodes("attachments", [
  "not-found",
  "not-attachable",
  "in-use",
  "pdf-no-text",
  "pdf-too-large",
  "pdf-unreadable",
]);

// An id that names no attachment of the viewer (or a malformed one).
export const attachmentNotFound = () =>
  fail("attachments.errors.not-found", { status: 404 });

// A linked attachment is part of a message: it goes with its conversation.
export const attachmentInUse = () =>
  fail("attachments.errors.in-use", { status: 409 });

// A PDF sent to a model that cannot read documents has to give its text: the
// send is refused (422) when it has none (a scan), is past the caps (20 MiB,
// 100 pages) or cannot be read (damaged, encrypted, too slow).
export const pdfRefused = (reason: PdfRefusal) =>
  fail(`attachments.errors.pdf-${reason}` as const, { status: 422 });

// The issue of one id of a send that cannot be attached.
export const notAttachable = (index: number) => ({
  path: `attachmentIds.${index}`,
  code: "attachments.errors.not-attachable" as const,
});
