import { isObjectIdString } from "@softistx/mongo";
import type {
  CreateMessageTemplateInput,
  UpdateMessageTemplateInput,
} from "../../generated/graphql/resolvers";
import type { MessageTemplateDocument } from "./templates.model";

export const isTemplateId = (id: string) => isObjectIdString(id);

export const storedVisibility = (
  visibility: "PRIVATE" | "TEAM",
): MessageTemplateDocument["visibility"] =>
  visibility === "TEAM" ? "team" : "private";

export const shownVisibility = (
  visibility: MessageTemplateDocument["visibility"],
) => (visibility === "team" ? ("TEAM" as const) : ("PRIVATE" as const));

// A member reads a template of their own and every TEAM one; the owner alone
// changes it. The one place this is decided.
export const readableBy = (
  template: Pick<MessageTemplateDocument, "ownerId" | "visibility">,
  viewerId: string,
) => template.ownerId === viewerId || template.visibility === "team";

export const ownedBy = (
  template: Pick<MessageTemplateDocument, "ownerId">,
  viewerId: string,
) => template.ownerId === viewerId;

// What a new template stores.
export const createDoc = (input: CreateMessageTemplateInput) => ({
  name: input.name.trim(),
  body: input.body.trim(),
  visibility: storedVisibility(input.visibility ?? "PRIVATE"),
});

// The stored changes of an update: only what the input names. `version` is a
// condition, not a value.
export function updatePatch(input: UpdateMessageTemplateInput) {
  return {
    ...(typeof input.name === "string" && { name: input.name.trim() }),
    ...(typeof input.body === "string" && { body: input.body.trim() }),
    ...(typeof input.visibility === "string" && {
      visibility: storedVisibility(input.visibility),
    }),
  };
}

// The texts a template's input holds, for the minors check.
export const textsOf = (input: {
  name?: string | null | undefined;
  body?: string | null | undefined;
}) => [input.name, input.body];

// A case-insensitive literal match, for the list's search.
export const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
