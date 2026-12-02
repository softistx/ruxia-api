import { isObjectIdString } from "@softistx/mongo";
import type {
  CreatePersonaInput,
  PersonaCatalogueFilter,
  PersonaGalleryItemInput,
  PersonaToolsInput,
  UpdatePersonaInput,
} from "../../generated/graphql/resolvers";
import { cursorScopeOf } from "../../shared/pagination";
import type { PersonaDocument } from "./models";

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

export const shownType = (type: PersonaDocument["type"]) =>
  type === "companion" ? ("COMPANION" as const) : ("ASSISTANT" as const);

// A text as stored: trimmed, and null when nothing is left.
export const textOrNull = (text: string | null | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

// A list of words as stored: trimmed, blanks and repeats dropped.
export const wordsOf = (words: readonly string[] | null | undefined) => [
  ...new Set((words ?? []).map((word) => word.trim()).filter(Boolean)),
];

// The gallery as stored: the keys, each description trimmed.
export const galleryOf = (
  items: readonly PersonaGalleryItemInput[] | null | undefined,
) =>
  (items ?? []).map((item) => ({
    key: item.key,
    description: item.description?.trim() ?? "",
    sensitive: item.sensitive ?? false,
  }));

// What a new persona stores of its type, maturity, profile and media.
export const profileOf = (input: CreatePersonaInput) => ({
  type: storedType(input.type ?? "ASSISTANT"),
  mature: input.mature ?? false,
  age: input.age ?? null,
  pronouns: textOrNull(input.pronouns),
  role: textOrNull(input.role),
  traits: wordsOf(input.traits),
  interests: wordsOf(input.interests),
  story: textOrNull(input.story),
  speakingStyle: textOrNull(input.speakingStyle),
  greeting: textOrNull(input.greeting),
  coverKey: input.coverKey ?? null,
  chatBackgroundKey: input.chatBackgroundKey ?? null,
  gallery: galleryOf(input.gallery),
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

// The system prompt of a persona: its structured profile (when any of it is
// set), then its free-text instructions. A persona with no profile reads as
// its instructions alone.
export function promptOf(
  persona: Pick<
    PersonaDocument,
    | "name"
    | "age"
    | "pronouns"
    | "role"
    | "traits"
    | "interests"
    | "story"
    | "speakingStyle"
    | "greeting"
    | "personality"
  >,
) {
  const lines = [
    persona.pronouns && `Pronouns: ${persona.pronouns}`,
    persona.age !== null && `Age: ${persona.age}`,
    persona.role && `Role: ${persona.role}`,
    persona.traits.length > 0 && `Traits: ${persona.traits.join(", ")}`,
    persona.interests.length > 0 &&
      `Interests: ${persona.interests.join(", ")}`,
    persona.story && `Story: ${persona.story}`,
    persona.speakingStyle && `Speaking style: ${persona.speakingStyle}`,
    persona.greeting &&
      `You open a conversation with this greeting: ${persona.greeting}`,
  ].filter((line): line is string => typeof line === "string");
  const instructions = persona.personality.trim();
  if (lines.length === 0) return instructions;
  return [
    `You are ${persona.name}.`,
    ...lines,
    ...(instructions === "" ? [] : [instructions]),
  ].join("\n");
}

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

// The text as a regular expression source that matches it literally.
export const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
      ...(search !== "" && { $or: [{ name: pattern }, { tagline: pattern }] }),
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
    ...(given(input.personality) && { personality: input.personality }),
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
    ...(input.age !== undefined && { age: input.age }),
    ...(input.pronouns !== undefined && {
      pronouns: textOrNull(input.pronouns),
    }),
    ...(input.role !== undefined && { role: textOrNull(input.role) }),
    ...(given(input.traits) && { traits: wordsOf(input.traits) }),
    ...(given(input.interests) && { interests: wordsOf(input.interests) }),
    ...(input.story !== undefined && { story: textOrNull(input.story) }),
    ...(input.speakingStyle !== undefined && {
      speakingStyle: textOrNull(input.speakingStyle),
    }),
    ...(input.greeting !== undefined && {
      greeting: textOrNull(input.greeting),
    }),
    ...(input.coverKey !== undefined && { coverKey: input.coverKey }),
    ...(input.chatBackgroundKey !== undefined && {
      chatBackgroundKey: input.chatBackgroundKey,
    }),
    ...(given(input.gallery) && { gallery: galleryOf(input.gallery) }),
    ...(makesPrivate && { featured: false, featuredRank: null }),
  };
}
