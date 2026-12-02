import type { FieldIssue } from "../../shared/errors";

// The kinds of artifact a model may make (docs/spec.md, section 4.11). The API
// stores the text and never runs it: the UI shows HTML and SVG in a sandboxed
// frame, Markdown and Mermaid rendered, code as code.
export const artifactKinds = [
  "html",
  "svg",
  "markdown",
  "code",
  "mermaid",
] as const;
export type ArtifactKind = (typeof artifactKinds)[number];

// The limits: the longest title, language and content, the most versions one
// artifact keeps and the most artifacts one conversation holds.
export const MAX_TITLE = 120;
export const MAX_LANGUAGE = 40;
export const MAX_CONTENT = 100_000;
export const MAX_VERSIONS = 50;
export const MAX_ARTIFACTS = 50;

// The tools the artifacts give a run. Their output is ids, never outside text,
// so a run that called them is not made untrusted (`memory.rules`).
export const CREATE_ARTIFACT = "create_artifact";
export const UPDATE_ARTIFACT = "update_artifact";
export const ARTIFACT_TOOLS = [CREATE_ARTIFACT, UPDATE_ARTIFACT] as const;

// The content of a version, on the field `content`: not blank, at most
// `MAX_CONTENT` characters.
export function contentIssues(content: string): FieldIssue[] {
  if (content.trim() === "") {
    return [{ path: "content", code: "validation.errors.required" }];
  }
  if (content.length > MAX_CONTENT) {
    return [
      {
        path: "content",
        code: "validation.errors.too-long",
        params: { max: MAX_CONTENT },
      },
    ];
  }
  return [];
}

// The title, on the field `title`: not blank, at most `MAX_TITLE` characters.
export function titleIssues(title: string): FieldIssue[] {
  if (title.trim() === "") {
    return [{ path: "title", code: "validation.errors.required" }];
  }
  if (title.trim().length > MAX_TITLE) {
    return [
      {
        path: "title",
        code: "validation.errors.too-long",
        params: { max: MAX_TITLE },
      },
    ];
  }
  return [];
}
