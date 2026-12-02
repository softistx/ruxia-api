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
  "gallery",
] as const;

// The media keys of an input, by path: the avatar, the cover, the chat
// background and each picture of the gallery. Shape only: the media kinds of
// the cover, background and gallery (and their upload claims) come with the
// upload pipeline.
function mediaKeys(input: {
  avatarKey?: string | null | undefined;
  coverKey?: string | null | undefined;
  chatBackgroundKey?: string | null | undefined;
  gallery?: readonly { key: string }[] | null | undefined;
}): [path: string, key: unknown][] {
  return [
    ["avatarKey", input.avatarKey],
    ["coverKey", input.coverKey],
    ["chatBackgroundKey", input.chatBackgroundKey],
    ...(input.gallery ?? []).map((item, index): [string, unknown] => [
      `gallery.${index}.key`,
      item.key,
    ]),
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
  gallery?: readonly { key: string }[] | null | undefined;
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
