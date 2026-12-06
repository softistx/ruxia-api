import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";
import type { ModelDocument } from "./models.model";

// The module's refusals (CONTEXT.md lists their codes). `disabled` and
// `offline` are what a send to a model answers (`requireAvailable`).
export const codes = defineCodes("models", [
  "not-found",
  "disabled",
  "offline",
  "sampler-out-of-range",
  "samplers-ollama-only",
  "unfiltered-claude",
  "prompt-note-too-long",
]);

// An id that names no model of the catalogue.
export const notFound = () => fail("models.errors.not-found", { status: 404 });

// The raw id beside the label the message prints.
const named = (model: Pick<ModelDocument, "_id" | "label">) => ({
  modelId: model._id,
  label: model.label,
});

// The model exists but an admin has not enabled it.
export const disabled = (model: Pick<ModelDocument, "_id" | "label">) =>
  fail("models.errors.disabled", { status: 409, params: named(model) });

// The model's server does not answer (the Mac is off): try another model.
export const offline = (model: Pick<ModelDocument, "_id" | "label">) =>
  fail("models.errors.offline", { status: 409, params: named(model) });

// A sampler value outside its bounds: the field and the bounds the message prints.
export const samplerOutOfRange = (
  field: string,
  bounds: { min: number; max: number },
) =>
  fail("models.errors.sampler-out-of-range", {
    status: 422,
    field,
    params: { field, min: bounds.min, max: bounds.max },
  });

// Sampler settings only exist on an Ollama model.
export const samplersOllamaOnly = (
  model: Pick<ModelDocument, "_id" | "label">,
) =>
  fail("models.errors.samplers-ollama-only", {
    status: 409,
    params: named(model),
  });

// A Claude model cannot be marked unfiltered: Anthropic's usage policy forbids
// explicit sexual content.
export const unfilteredClaude = (model: Pick<ModelDocument, "_id" | "label">) =>
  fail("models.errors.unfiltered-claude", {
    status: 409,
    params: named(model),
  });

// A prompt note over its limit.
export const promptNoteTooLong = (max: number) =>
  fail("models.errors.prompt-note-too-long", {
    status: 422,
    params: { max },
  });
