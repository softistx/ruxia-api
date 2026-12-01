import { AiError, type AnyTool, defineTool } from "@softistx/ai-core";
import type { GraphQLError } from "graphql";
import { z } from "zod";
import type { ArtifactDocument } from "./artifacts.model";
import {
  artifactKinds,
  CREATE_ARTIFACT,
  MAX_CONTENT,
  MAX_LANGUAGE,
  MAX_TITLE,
  UPDATE_ARTIFACT,
} from "./artifacts.rules";
import { type ArtifactRef, refOf } from "./artifacts.utils";

// What the two tools do to the conversation's artifacts: the service, bound to
// the run.
export interface ArtifactActions {
  create(input: {
    kind: (typeof artifactKinds)[number];
    title: string;
    language?: string | undefined;
    content: string;
  }): Promise<ArtifactDocument>;
  update(
    id: string,
    content: string,
  ): Promise<{ artifact: ArtifactDocument; version: number }>;
}

// A refusal of the artifacts (its GraphQL error) as the tool error the model
// reads: the code only, in `details`.
const toolFailure = (error: unknown) => {
  const code = (error as GraphQLError | undefined)?.extensions?.["code"];
  if (typeof code !== "string") return error;
  return new AiError("TOOL_FAILED", "the artifacts refused it", {
    details: [{ code }],
  });
};

// The `create_artifact` and `update_artifact` tools of one run. They write the
// member's own conversation only, so neither is proposed for confirmation. Their
// answer is the reference (`artifactId`, `version`, `kind`, `title`), never the
// content: a message shows it as an artifact part.
export function artifactTools(actions: ArtifactActions): AnyTool[] {
  const create = defineTool({
    name: CREATE_ARTIFACT,
    description:
      "Creates a document the user keeps beside the conversation: a web page (HTML), a vector image (SVG), a text (MARKDOWN), a source file (CODE) or a diagram (MERMAID). Use it for substantial, self-contained content the user will reuse, not for a short answer. Answer with the artifact's id so that it can be updated later.",
    input: z.object({
      kind: z.enum(artifactKinds).describe("The kind of document."),
      title: z.string().trim().min(1).max(MAX_TITLE).describe("A short title."),
      language: z
        .string()
        .trim()
        .min(1)
        .max(MAX_LANGUAGE)
        .optional()
        .describe("For CODE, the programming language."),
      content: z
        .string()
        .min(1)
        .max(MAX_CONTENT)
        .describe("The whole content of the document."),
    }),
    execute: async (input): Promise<ArtifactRef> => {
      try {
        return refOf(await actions.create(input), 1);
      } catch (error) {
        throw toolFailure(error);
      }
    },
  });
  const update = defineTool({
    name: UPDATE_ARTIFACT,
    description:
      "Replaces the content of an artifact made in this conversation with a new version, by its id. Send the whole new content, not a patch. The earlier versions are kept.",
    input: z.object({
      id: z.string().min(1).max(40).describe("The id of the artifact."),
      content: z
        .string()
        .min(1)
        .max(MAX_CONTENT)
        .describe("The whole new content of the document."),
    }),
    execute: async ({ id, content }): Promise<ArtifactRef> => {
      try {
        const done = await actions.update(id, content);
        return refOf(done.artifact, done.version);
      } catch (error) {
        throw toolFailure(error);
      }
    },
  });
  return [create, update];
}
