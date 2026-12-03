// The `errorCode`s the API itself writes on a FAILED answer, beside the SDK's
// wire codes (`MODEL_ERROR`, ...). Internal: they are in no GraphQL error
// inventory, a client reads them as `Message.errorCode` (CONTEXT.md, "Runs").

// The server went down under the run (the boot sweep, or `abortAll`).
export const INTERRUPTED = "INTERRUPTED";

// The run passed the longest a run may last.
export const TIMEOUT = "TIMEOUT";

// The answer could not be written when the run ended; the message was
// released by hand.
export const FINALISE_FAILED = "FINALISE_FAILED";

// The answer paired sexual content with a minor: blanked and failed, whatever
// the persona (the output check of the legal floor).
export const MINOR_CONTENT = "MINOR_CONTENT";
