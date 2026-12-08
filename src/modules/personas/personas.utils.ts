import { isObjectIdString } from "@softistx/mongo";
import type {
  CreatePersonaInput,
  PersonaCatalogueFilter,
  PersonaToolsInput,
  UpdatePersonaInput,
} from "../../generated/graphql/resolvers";
import { cursorScopeOf } from "../../shared/pagination";
import { escapeRegex } from "../../shared/text";
import type {
  Heat,
  PersonaDocument,
  RelationshipStage,
  ReplyLength,
} from "./models";

// A value the input gave: neither left out nor null (a null on a field that
// cannot be cleared was refused before, see `personas.rules.ts`).
export const given = <T>(value: T | null | undefined): value is T =>
  value !== undefined && value !== null;

// Whether `id` can name a persona at all (a malformed one is `not-found`, not
// a storage error).
export const isPersonaId = (id: string) => isObjectIdString(id);

// The visibility as the schema names it, and as the document stores it. The
// generated Zod of the inputs checks the schema's names, so the inputs reach
// the service in them.
export const storedVisibility = (
  visibility: "PRIVATE" | "TEAM",
): PersonaDocument["visibility"] =>
  visibility === "TEAM" ? "team" : "private";

export const shownVisibility = (visibility: PersonaDocument["visibility"]) =>
  visibility === "team" ? ("TEAM" as const) : ("PRIVATE" as const);

// The type as the schema names it, and as the document stores it.
export const storedType = (
  type: "ASSISTANT" | "COMPANION",
): PersonaDocument["type"] =>
  type === "COMPANION" ? "companion" : "assistant";

const STORED_REPLY_LENGTHS = {
  SHORT: "short",
  CONCISE: "concise",
  NORMAL: "normal",
  DETAILED: "detailed",
  LONG: "long",
} as const satisfies Record<string, ReplyLength>;

export type ShownReplyLength = keyof typeof STORED_REPLY_LENGTHS;

export const storedReplyLength = (
  length: ShownReplyLength | null | undefined,
): PersonaDocument["replyLength"] =>
  length == null ? null : STORED_REPLY_LENGTHS[length];

export const shownReplyLength = (length: ReplyLength) =>
  length.toUpperCase() as ShownReplyLength;

const STORED_HEATS = {
  TENDER: "tender",
  WARM: "warm",
  HOT: "hot",
} as const satisfies Record<string, Heat>;

export type ShownHeat = keyof typeof STORED_HEATS;

export const storedHeat = (
  heat: ShownHeat | null | undefined,
): PersonaDocument["heat"] => (heat == null ? null : STORED_HEATS[heat]);

export const shownHeat = (heat: Heat) => heat.toUpperCase() as ShownHeat;

const STORED_STAGES = {
  MEETING: "meeting",
  ACQUAINTANCE: "acquaintance",
  CLOSENESS: "closeness",
  ATTRACTION: "attraction",
  INTIMACY: "intimacy",
} as const satisfies Record<string, RelationshipStage>;

export type ShownStage = keyof typeof STORED_STAGES;

export const storedStage = (stage: ShownStage): RelationshipStage =>
  STORED_STAGES[stage];

export const shownStage = (stage: RelationshipStage) =>
  stage.toUpperCase() as ShownStage;

// Whether the relationship evolves: only a companion's, and a persona that
// is not one never does, whatever was stored.
export const evolvesOf = (
  persona: Pick<PersonaDocument, "type" | "relationshipEvolves">,
) => persona.type === "companion" && persona.relationshipEvolves === true;

export const shownType = (type: PersonaDocument["type"]) =>
  type === "companion" ? ("COMPANION" as const) : ("ASSISTANT" as const);

// A text as stored: trimmed, and null when nothing is left.
export const textOrNull = (text: string | null | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

// What a new persona stores of its type, maturity and description: the rest
// is set later through the update.
export const profileOf = (input: CreatePersonaInput) => ({
  type: storedType(input.type ?? "ASSISTANT"),
  mature: input.mature ?? false,
  roleplay: input.roleplay ?? false,
  replyLength: storedReplyLength(input.replyLength),
  heat: storedHeat(input.heat),
  // A companion's relationship evolves unless the creator turned it off.
  relationshipStart: storedStage(input.relationshipStart ?? "MEETING"),
  relationshipEvolves:
    input.relationshipEvolves ?? (input.type ?? "ASSISTANT") === "COMPANION",
  age: input.age ?? null,
  description: input.description?.trim() ?? "",
});

// What decides whether a persona may be mature, after an update: the input's
// value where it names one, else the stored one.
export const maturityAfter = (
  current: Pick<PersonaDocument, "mature" | "age" | "defaultModelId">,
  input: UpdatePersonaInput,
) => ({
  mature: input.mature ?? current.mature,
  age: input.age === undefined ? current.age : input.age,
  modelId: input.defaultModelId ?? current.defaultModelId,
});

// What decides a persona's kind after an update: the input's value where it
// names one, else the stored one.
export const typedAfter = (
  current: Pick<
    PersonaDocument,
    "type" | "mature" | "age" | "relationshipEvolves"
  >,
  input: UpdatePersonaInput,
) => ({
  type: input.type == null ? current.type : storedType(input.type),
  mature: input.mature ?? current.mature,
  age: input.age === undefined ? current.age : input.age,
  relationshipEvolves: input.relationshipEvolves ?? current.relationshipEvolves,
});

// A member reads a persona of their own and every TEAM one; the owner alone
// changes it. The one place this is decided.
export const readableBy = (
  persona: Pick<PersonaDocument, "ownerId" | "visibility">,
  viewerId: string,
) => persona.ownerId === viewerId || persona.visibility === "team";

export const ownedBy = (
  persona: Pick<PersonaDocument, "ownerId">,
  viewerId: string,
) => persona.ownerId === viewerId;

// The name of a copy: the original's, with the copy's mark in the viewer's
// language, cut so it still fits the name's 80 characters.
export function copyName(name: string, locale: "fr" | "en") {
  const mark = locale === "fr" ? " (copie)" : " (copy)";
  return `${name.slice(0, 80 - mark.length).trimEnd()}${mark}`;
}

// The tools after a change: only the fields the input names change.
export function mergedTools(
  current: PersonaDocument["tools"],
  change: PersonaToolsInput | null | undefined,
): PersonaDocument["tools"] {
  if (change === undefined || change === null) return current;
  return {
    webSearch: change.webSearch ?? current.webSearch,
    artifacts: change.artifacts ?? current.artifacts,
    memory: change.memory ?? current.memory,
    mcpServerIds:
      change.mcpServerIds === undefined || change.mcpServerIds === null
        ? current.mcpServerIds
        : uniqueIds(change.mcpServerIds),
  };
}

// A list of ids as stored: each once, in the order given.
export const uniqueIds = (ids: readonly string[]) => [...new Set(ids)];

// What the catalogue reads: the TEAM personas (the mature ones only when
// `matureOpen`: the team allows them and the viewer confirmed), narrowed by the filter, in the
// order that suits it (the featured ones by rank, else by name), and the
// fingerprint that binds a cursor to that list.
export function catalogueQuery(
  filter: PersonaCatalogueFilter | null | undefined,
  matureOpen: boolean,
) {
  const search = filter?.search?.trim() ?? "";
  const featuredOnly = filter?.featuredOnly === true;
  const pattern = { $regex: escapeRegex(search), $options: "i" };
  return {
    filter: {
      visibility: "team" as const,
      // A mature persona is listed only to a viewer who may open it.
      ...(!matureOpen && { mature: { $ne: true } }),
      ...(featuredOnly && { featured: true }),
      ...(search !== "" && {
        $or: [
          { name: pattern },
          { tagline: pattern },
          { description: pattern },
        ],
      }),
    },
    orderBy: featuredOnly ? ("featuredRank" as const) : ("name" as const),
    scope: cursorScopeOf("catalogue", [
      search.toLowerCase(),
      featuredOnly,
      matureOpen,
    ]),
  };
}

// The stored changes of an update: only what the input names. Making a persona
// PRIVATE again unfeatures it. `version` is a condition, not a value.
export function updatePatch(
  persona: PersonaDocument,
  input: UpdatePersonaInput,
) {
  const makesPrivate =
    input.visibility === "PRIVATE" && persona.visibility === "team";
  return {
    ...(given(input.name) && { name: input.name.trim() }),
    ...(input.avatarKey !== undefined && { avatarKey: input.avatarKey }),
    ...(given(input.tagline) && { tagline: input.tagline.trim() }),
    ...(given(input.description) && { description: input.description.trim() }),
    ...(given(input.scenario) && { scenario: input.scenario.trim() }),
    ...(given(input.defaultModelId) && {
      defaultModelId: input.defaultModelId,
    }),
    ...(given(input.tools) && {
      tools: mergedTools(persona.tools, input.tools),
    }),
    ...(given(input.projectIds) && {
      projectIds: uniqueIds(input.projectIds),
    }),
    ...(input.voiceId !== undefined && { voiceId: input.voiceId }),
    ...(given(input.visibility) && {
      visibility: storedVisibility(input.visibility),
    }),
    ...(given(input.type) && { type: storedType(input.type) }),
    ...(given(input.mature) && { mature: input.mature }),
    ...(given(input.roleplay) && { roleplay: input.roleplay }),
    ...(input.replyLength !== undefined && {
      replyLength: storedReplyLength(input.replyLength),
    }),
    ...(input.heat !== undefined && { heat: storedHeat(input.heat) }),
    ...(given(input.relationshipStart) && {
      relationshipStart: storedStage(input.relationshipStart),
    }),
    ...(given(input.relationshipEvolves) && {
      relationshipEvolves: input.relationshipEvolves,
    }),
    ...(input.age !== undefined && { age: input.age }),
    ...(input.greeting !== undefined && {
      greeting: textOrNull(input.greeting),
    }),
    ...(input.coverKey !== undefined && { coverKey: input.coverKey }),
    ...(input.chatBackgroundKey !== undefined && {
      chatBackgroundKey: input.chatBackgroundKey,
    }),
    ...(makesPrivate && { featured: false, featuredRank: null }),
  };
}

// The persona field each media role is stored in.
export const roleFields = {
  AVATAR: "avatarKey",
  COVER: "coverKey",
  CHAT_BACKGROUND: "chatBackgroundKey",
} as const;

type Roles = Pick<
  PersonaDocument,
  "avatarKey" | "coverKey" | "chatBackgroundKey"
>;

// The gallery picture each role uses: the one whose file the role points at,
// null for a role that is unset or uses a separate upload.
export function mediaRolesOf(
  persona: Roles & { gallery: readonly { id: string; key: string }[] },
) {
  const itemOf = (key: string | null) =>
    key === null
      ? null
      : (persona.gallery.find((item) => item.key === key)?.id ?? null);
  return {
    avatarItemId: itemOf(persona.avatarKey),
    coverItemId: itemOf(persona.coverKey),
    chatBackgroundItemId: itemOf(persona.chatBackgroundKey),
  };
}

// The roles to clear when the picture with this file leaves the gallery.
export function clearedRoles(persona: Roles, key: string) {
  return {
    ...(persona.avatarKey === key && { avatarKey: null }),
    ...(persona.coverKey === key && { coverKey: null }),
    ...(persona.chatBackgroundKey === key && { chatBackgroundKey: null }),
  };
}

// A gallery picture as stored.
export const newGalleryItem = (
  item: { key: string; caption?: string | null; sensitive?: boolean | null },
  id: string,
) => ({
  id,
  key: item.key,
  caption: item.caption?.trim() ?? "",
  sensitive: item.sensitive ?? false,
});

// A key the input changes (a key already stored passes unchecked: a copy keeps
// the files of the persona it was made from).
export const changed = (
  given: string | null | undefined,
  stored: string | null,
) => (given === stored ? undefined : given);

// The first word of a display name: what a persona calls the member by.
export function firstNameOf(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}
