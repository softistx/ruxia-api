import type { GraphQLError } from "graphql";
import type { ArtifactDocument } from "./artifacts.model";
import {
  ARTIFACT_TOOLS,
  type ArtifactKind,
  artifactKinds,
} from "./artifacts.rules";

// What a tool answers the model, and what a message shows of it: the artifact
// and the version just written (never the content: the model wrote it, and the
// client reads it through `artifact(id)`).
export type ArtifactRef = {
  artifactId: string;
  version: number;
  kind: ArtifactKind;
  title: string;
};

export const refOf = (
  artifact: Pick<ArtifactDocument, "_id" | "kind" | "title">,
  version: number,
): ArtifactRef => ({
  artifactId: String(artifact._id),
  version,
  kind: artifact.kind,
  title: artifact.title,
});

// Whether a refusal says the conversation is not readable (not found).
export const isConversationMissing = (error: unknown) =>
  (error as GraphQLError | undefined)?.extensions?.["code"] ===
  "conversations.errors.not-found";

// The reference a stored `tool-result` part carries when it is a successful
// `create_artifact` or `update_artifact`; null for any other part.
export function artifactRefOf(part: {
  type: string;
  name?: string;
  isError?: boolean;
  output?: unknown;
}): ArtifactRef | null {
  if (
    part.type !== "tool-result" ||
    part.isError === true ||
    !(ARTIFACT_TOOLS as readonly string[]).includes(part.name ?? "")
  ) {
    return null;
  }
  const output = part.output as Partial<ArtifactRef> | null | undefined;
  if (
    typeof output?.artifactId !== "string" ||
    typeof output.version !== "number" ||
    !(artifactKinds as readonly unknown[]).includes(output.kind) ||
    typeof output.title !== "string"
  ) {
    return null;
  }
  return {
    artifactId: output.artifactId,
    version: output.version,
    kind: output.kind as ArtifactKind,
    title: output.title,
  };
}
