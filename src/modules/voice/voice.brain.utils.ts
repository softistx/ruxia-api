import { type Viewer, viewerOf } from "../../auth/viewer";

// The code of a coded refusal (a `fail`), undefined for anything else.
export function refusalCode(error: unknown) {
  const code = (error as { extensions?: { code?: unknown } } | undefined)
    ?.extensions?.code;
  return error instanceof Error && typeof code === "string" ? code : undefined;
}

// The conversation owner's viewer, for the runs the brain starts as them: a
// member (the conversation is theirs), French until their settings are read
// by the runs themselves.
export const brainViewer = (ownerId: string, superAdmin = false): Viewer =>
  viewerOf(
    { id: ownerId, email: "", name: "", hasSecondFactor: false },
    undefined,
    "member",
    null,
    superAdmin,
  );
