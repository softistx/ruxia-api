import { isObjectIdString } from "@softistx/mongo";
import type {
  StudioDraftFieldsInput,
  StudioDraftKind,
} from "../../generated/graphql/resolvers";
import type { StudioKind } from "./studio.model";
import { fieldNames } from "./studio.rules";

export const isDraftId = (id: string) => isObjectIdString(id);

export const storedKind = (kind: StudioDraftKind): StudioKind =>
  kind === "ASSISTANT" ? "assistant" : kind === "SKILL" ? "skill" : "template";

export const shownKind = (kind: StudioKind): StudioDraftKind =>
  kind === "assistant" ? "ASSISTANT" : kind === "skill" ? "SKILL" : "TEMPLATE";

// The upper-case name a GraphQL field enum gives a draft's field.
export const fieldKey = (name: string) => name.toLowerCase();

// The fields a client edits, as the names it gave (a name left out is not
// touched; null clears the text).
export function editedFields(
  fields: StudioDraftFieldsInput,
): Record<string, string | null> {
  const edited: Record<string, string | null> = {};
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) edited[name] = value;
  }
  return edited;
}

// The stored fields after an edit: a cleared (null or blank) text is dropped,
// the others are trimmed.
export function mergedFields(
  stored: Record<string, string>,
  edited: Record<string, string | null>,
): Record<string, string> {
  const merged = { ...stored };
  for (const [name, value] of Object.entries(edited)) {
    const text = (value ?? "").trim();
    if (text === "") delete merged[name];
    else merged[name] = text;
  }
  return merged;
}

// A draft's fields restricted to the names its kind has, in order.
export function keptFields(
  kind: StudioKind,
  fields: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    fieldNames(kind).flatMap((name) =>
      fields[name] === undefined ? [] : [[name, fields[name]]],
    ),
  );
}

// The texts a draft's input holds, for the minors check.
export const textsOf = (
  brief: string | null | undefined,
  edited: Record<string, string | null>,
) => [brief, ...Object.values(edited)];

// The GraphQL view of a draft's stored texts: null for a text it does not
// hold (or that is empty).
export const shownFields = (fields: Record<string, string>) => ({
  name: fields["name"] || null,
  tagline: fields["tagline"] || null,
  description: fields["description"] || null,
  scenario: fields["scenario"] || null,
  greeting: fields["greeting"] || null,
  instructions: fields["instructions"] || null,
  body: fields["body"] || null,
});
