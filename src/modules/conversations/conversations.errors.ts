import { defineCodes } from "../../i18n/define-codes";
import { Throttled } from "../../limits/ports";
import { fail, retryParams } from "../../shared/errors";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// conversation that does not exist, is deleted, or is another member's: the
// three look alike on purpose, the admin's included. `invalid-parent` and
// `invalid-emoji` are field issues (`parentId`, `emoji`); `run-in-progress` is
// the send's and `run-not-found` the stop's and the run stream's.
export const codes = defineCodes("conversations", [
  "not-found",
  "invalid-cursor",
  "invalid-parent",
  "run-in-progress",
  "run-not-found",
  "model-unavailable",
  "persona-unavailable",
  "too-many-messages",
  "message-not-found",
  "not-editable",
  "not-regenerable",
  "invalid-emoji",
  "reaction-limit",
  "restore-expired",
  "message-restore-expired",
  "parent-deleted",
  "too-many-exports",
  "action-not-found",
  "action-expired",
  "not-a-companion",
  "companion-thread",
  "too-many-resets",
  "model-play-mode",
  "minor-content",
  "relationship-off",
]);

// An id that names no conversation of the viewer (or a malformed one).
export const notFound = () =>
  fail("conversations.errors.not-found", { status: 404 });

// A cursor that does not belong to this list.
export const invalidCursor = () =>
  fail("conversations.errors.invalid-cursor", { status: 400 });

// An answer is still being written in this conversation: wait for it or stop
// it.
export const runInProgress = () =>
  fail("conversations.errors.run-in-progress", { status: 409 });

// A run id that names no run of the viewer.
export const runNotFound = () =>
  fail("conversations.errors.run-not-found", { status: 404 });

// `modelId` names no model, or one an administrator has not enabled. An
// Ollama model that is merely offline is accepted here.
export const modelUnavailable = () =>
  fail("conversations.errors.model-unavailable", {
    status: 409,
    field: "modelId",
  });

// The conversation's persona can no longer be read by the viewer (it was made
// PRIVATE by someone else): the conversation stays readable, not continuable.
export const personaUnavailable = () =>
  fail("conversations.errors.persona-unavailable", { status: 409 });

// An id that names no message of the viewer's live conversations (or a
// malformed one): another member's, the admin's included.
export const messageNotFound = () =>
  fail("conversations.errors.message-not-found", { status: 404 });

// Only a member's own message can be edited: not an answer.
export const notEditable = () =>
  fail("conversations.errors.not-editable", { status: 409 });

// Only an answer can be regenerated: not a member's message.
export const notRegenerable = () =>
  fail("conversations.errors.not-regenerable", { status: 409 });

// A message already carries the most reactions it may.
export const reactionLimit = () =>
  fail("conversations.errors.reaction-limit", { status: 409 });

// The 30 days a deleted conversation can be restored in have passed.
export const restoreExpired = () =>
  fail("conversations.errors.restore-expired", { status: 409 });

// The 30 days a deleted message can be restored in have passed.
export const messageRestoreExpired = () =>
  fail("conversations.errors.message-restore-expired", { status: 409 });

// The message to restore follows one that is deleted: restore that one first.
export const parentDeleted = () =>
  fail("conversations.errors.parent-deleted", { status: 409 });

// Past the exports' limit: when to try again, in seconds and minutes.
export const tooManyExports = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("conversations.errors.too-many-exports", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts an export against the account's limit; a refusal is 429.
export async function limitedExport(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyExports(error.retryAfter);
    throw error;
  }
}

// Past the sends' limit: when to try again, in seconds and minutes.
export const tooManyMessages = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("conversations.errors.too-many-messages", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a send against the account's limit; a refusal is 429.
export async function limitedSend(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyMessages(error.retryAfter);
    throw error;
  }
}

// An id that names no proposed action of the viewer (or a malformed one):
// another member's, the admin's included.
export const actionNotFound = () =>
  fail("conversations.errors.action-not-found", { status: 404 });

// The action's time to be answered has passed: nothing ran.
export const actionExpired = () =>
  fail("conversations.errors.action-expired", { status: 409 });

// The conversation's persona does not let its relationship evolve (or is not
// a companion): there is nothing to start over.
export const relationshipOff = () =>
  fail("conversations.errors.relationship-off", {
    status: 409,
    field: "id",
  });

// The persona is an assistant: only a companion has one thread and a reset.
export const notACompanion = () =>
  fail("conversations.errors.not-a-companion", {
    status: 409,
    field: "personaId",
  });

// A companion's thread is never deleted (it is the only one): reset it
// instead, which starts it afresh.
export const companionThread = () =>
  fail("conversations.errors.companion-thread", { status: 409 });

// Past the resets' limit: when to try again, in seconds and minutes.
export const tooManyResets = (retryAfter: number) => {
  const params = retryParams(retryAfter);
  return fail("conversations.errors.too-many-resets", {
    status: 429,
    params,
    extensions: params,
  });
};

// Counts a reset against the account's limit; a refusal is 429.
export async function limitedReset(limit: () => Promise<void>) {
  try {
    await limit();
  } catch (error) {
    if (error instanceof Throttled) throw tooManyResets(error.retryAfter);
    throw error;
  }
}

// "Mode Play" (the Play Store app) never runs on a model an administrator
// marked unfiltered.
export const modelPlayMode = () =>
  fail("conversations.errors.model-play-mode", {
    status: 403,
    field: "modelId",
  });

// A member's message pairs sexual content with a minor: refused before
// anything is written, whatever the persona.
export const minorContent = () =>
  fail("conversations.errors.minor-content", { status: 422 });
