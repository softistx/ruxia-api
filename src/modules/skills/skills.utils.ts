import { isObjectIdString } from "@softistx/mongo";
import type {
  CreateSkillInput,
  UpdateSkillInput,
} from "../../generated/graphql/resolvers";
import type { SkillDocument } from "./skills.model";

export const isSkillId = (id: string) => isObjectIdString(id);

export const storedVisibility = (
  visibility: "PRIVATE" | "TEAM",
): SkillDocument["visibility"] => (visibility === "TEAM" ? "team" : "private");

export const shownVisibility = (visibility: SkillDocument["visibility"]) =>
  visibility === "team" ? ("TEAM" as const) : ("PRIVATE" as const);

// A member reads a skill of their own and every TEAM one; the owner alone
// changes it. The one place this is decided.
export const readableBy = (
  skill: Pick<SkillDocument, "ownerId" | "visibility">,
  viewerId: string,
) => skill.ownerId === viewerId || skill.visibility === "team";

export const ownedBy = (
  skill: Pick<SkillDocument, "ownerId">,
  viewerId: string,
) => skill.ownerId === viewerId;

const trimmedFiles = (files: readonly { name: string; text: string }[]) =>
  files.map((file) => ({ name: file.name.trim(), text: file.text }));

// What a new skill stores.
export const createDoc = (input: CreateSkillInput) => ({
  name: input.name.trim(),
  description: input.description.trim(),
  instructions: input.instructions.trim(),
  files: trimmedFiles(input.files ?? []),
  visibility: storedVisibility(input.visibility ?? "PRIVATE"),
});

// The stored changes of an update: only what the input names. `version` is a
// condition, not a value.
export function updatePatch(input: UpdateSkillInput) {
  return {
    ...(typeof input.name === "string" && { name: input.name.trim() }),
    ...(typeof input.description === "string" && {
      description: input.description.trim(),
    }),
    ...(typeof input.instructions === "string" && {
      instructions: input.instructions.trim(),
    }),
    ...(Array.isArray(input.files) && { files: trimmedFiles(input.files) }),
    ...(typeof input.visibility === "string" && {
      visibility: storedVisibility(input.visibility),
    }),
  };
}

// The texts a skill's input holds, for the minors check.
export const textsOf = (input: {
  name?: string | null | undefined;
  description?: string | null | undefined;
  instructions?: string | null | undefined;
  files?: readonly { name: string; text: string }[] | null | undefined;
}) => [
  input.name,
  input.description,
  input.instructions,
  ...(input.files ?? []).flatMap((file) => [file.name, file.text]),
];
