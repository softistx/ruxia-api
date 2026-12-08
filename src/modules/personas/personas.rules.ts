import { isMediaKey } from "@softistx/alxia-media";
import type {
  CreatePersonaInput,
  UpdatePersonaInput,
} from "../../generated/graphql/resolvers";
import { type FieldIssue, required } from "../../shared/errors";

// The fields an update may not clear: a null on one is refused as `required`.
const keptFields = [
  "name",
  "tagline",
  "description",
  "scenario",
  "defaultModelId",
  "tools",
  "projectIds",
  "visibility",
  "type",
  "mature",
  "roleplay",
  "relationshipStart",
  "relationshipEvolves",
] as const;

// What decides the kind of a persona: its type and the three fields an
// assistant leaves empty.
export interface TypedState {
  type: "assistant" | "companion";
  mature: boolean;
  age: number | null;
  relationshipEvolves: boolean;
}

// An ASSISTANT is never adult, has no age and no relationship: each field it
// breaks is an issue on its path. A COMPANION keeps all of them.
export function assistantIssues(state: TypedState): FieldIssue[] {
  if (state.type !== "assistant") return [];
  const issues: FieldIssue[] = [];
  if (state.mature) {
    issues.push({
      path: "mature",
      code: "personas.errors.assistant-not-adult",
    });
  }
  if (state.age !== null) {
    issues.push({ path: "age", code: "personas.errors.assistant-no-age" });
  }
  if (state.relationshipEvolves) {
    issues.push({
      path: "relationshipEvolves",
      code: "personas.errors.assistant-no-relationship",
    });
  }
  return issues;
}

// The media keys of an input, by path: the avatar, the cover and the chat
// background (the gallery has its own operations).
function mediaKeys(input: {
  avatarKey?: string | null | undefined;
  coverKey?: string | null | undefined;
  chatBackgroundKey?: string | null | undefined;
}): [path: string, key: unknown][] {
  return [
    ["avatarKey", input.avatarKey],
    ["coverKey", input.coverKey],
    ["chatBackgroundKey", input.chatBackgroundKey],
  ];
}

// The checks both inputs share: a name that is only blanks, and a media key
// that is not one (a UUID). Each issue is on its path.
function sharedIssues(input: {
  name?: string | null | undefined;
  tagline?: string | null | undefined;
  avatarKey?: string | null | undefined;
  coverKey?: string | null | undefined;
  chatBackgroundKey?: string | null | undefined;
}): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (typeof input.name === "string" && input.name.trim() === "") {
    issues.push({ path: "name", code: "validation.errors.required" });
  }
  // The tagline is one line.
  if (
    typeof input.tagline === "string" &&
    /[\r\n]/.test(input.tagline.trim())
  ) {
    issues.push({ path: "tagline", code: "validation.errors.invalid" });
  }
  for (const [path, key] of mediaKeys(input)) {
    if (typeof key === "string" && !isMediaKey(key)) {
      issues.push({ path, code: "validation.errors.invalid" });
    }
  }
  return issues;
}

export const createIssues = (input: CreatePersonaInput) => sharedIssues(input);

export const updateIssues = (input: UpdatePersonaInput) => [
  ...required(input, keptFields),
  ...sharedIssues(input),
];

// The longest nickname a member gives a persona.
export const NICKNAME_MAX = 60;

// What a member's nickname for a persona becomes: trimmed, null when blank
// (blank or null clears it). A nickname is one line, at most 60 characters.
export function nicknameIssues(nickname: string | null | undefined) {
  const text = nicknameOf(nickname) ?? "";
  const issues: FieldIssue[] = [];
  if (/[\r\n]/.test(text)) {
    issues.push({ path: "nickname", code: "validation.errors.invalid" });
  }
  if (text.length > NICKNAME_MAX) {
    issues.push({
      path: "nickname",
      code: "validation.errors.too-long",
      params: { max: NICKNAME_MAX },
    });
  }
  return issues;
}

export const nicknameOf = (nickname: string | null | undefined) => {
  const text = nickname?.trim() ?? "";
  return text === "" ? null : text;
};

// What a batch of new gallery pictures must satisfy, each issue on its path
// (`items.<i>.key`, `items.<i>.caption`): a media key, not already in the
// gallery nor earlier in the batch, a one-line caption.
export function newItemsIssues(
  items: readonly { key: string; caption?: string | null | undefined }[],
  stored: readonly { key: string }[],
): FieldIssue[] {
  const seen = new Set(stored.map((item) => item.key));
  return items.flatMap((item, index) => {
    const issues: FieldIssue[] = [];
    if (!isMediaKey(item.key) || seen.has(item.key)) {
      issues.push({
        path: `items.${index}.key`,
        code: "validation.errors.invalid",
      });
    }
    seen.add(item.key);
    issues.push(...captionIssues(item.caption, `items.${index}.caption`));
    return issues;
  });
}

// A caption is one line.
export function captionIssues(
  caption: string | null | undefined,
  path = "caption",
): FieldIssue[] {
  return typeof caption === "string" && /[\r\n]/.test(caption.trim())
    ? [{ path, code: "validation.errors.invalid" }]
    : [];
}

// A new order of the gallery names exactly the stored pictures, each once: an
// unknown or repeated id is on `ids.<i>`, a missing one on `ids`.
export function reorderIssues(
  ids: readonly string[],
  stored: readonly { id: string }[],
): FieldIssue[] {
  const known = new Set(stored.map((item) => item.id));
  const seen = new Set<string>();
  const issues: FieldIssue[] = ids.flatMap((id, index) => {
    const bad = !known.has(id) || seen.has(id);
    seen.add(id);
    return bad
      ? [{ path: `ids.${index}`, code: "validation.errors.invalid" }]
      : [];
  });
  if (issues.length === 0 && seen.size !== known.size) {
    issues.push({ path: "ids", code: "validation.errors.invalid" });
  }
  return issues;
}
