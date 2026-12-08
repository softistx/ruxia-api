import { defineCollection, id, type ReadDocumentOf } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "../../../shared/actors";

export const personaVisibilities = ["private", "team"] as const;
export type PersonaVisibility = (typeof personaVisibilities)[number];

export const personaTypes = ["assistant", "companion"] as const;
export type PersonaType = (typeof personaTypes)[number];
export const replyLengths = [
  "short",
  "concise",
  "normal",
  "detailed",
  "long",
] as const;
export type ReplyLength = (typeof replyLengths)[number];
// How intimate a mature persona may be on an unfiltered model.
export const heats = ["tender", "warm", "hot"] as const;
export type Heat = (typeof heats)[number];
// How far a companion's relationship with the member has come, in order.
export const relationshipStages = [
  "meeting",
  "acquaintance",
  "closeness",
  "attraction",
  "intimacy",
] as const;
export type RelationshipStage = (typeof relationshipStages)[number];

// The longest caption of a gallery picture.
export const CAPTION_MAX = 200;

// One picture of a companion's gallery: its own id (what the gallery
// mutations name), a media key (never a URL), a one-line caption (what the
// picture shows; the model reads it when it sends the picture), and whether it
// must be hidden until the member chooses to see it. Its place is its place
// in the array.
export const personaGalleryItem = z.object({
  id: z.uuid(),
  key: z.string().max(64),
  caption: z.string().trim().max(CAPTION_MAX).default(""),
  sensitive: z.boolean().default(false),
});
export type PersonaGalleryItem = z.infer<typeof personaGalleryItem>;

// The most pictures a gallery holds.
export const MAX_GALLERY = 12;

// What a persona may use in a conversation (docs/spec.md, section 4.3).
// `mcpServerIds` names the enabled MCP servers it may call (the mcp-servers
// module checks them on every write).
export const personaTools = z.object({
  webSearch: z.boolean().default(false),
  artifacts: z.boolean().default(false),
  memory: z.boolean().default(false),
  mcpServerIds: z.array(z.string().min(1).max(64)).max(20).default([]),
});

// A persona: an AI contact with its own name, voice and instructions. Owned by
// one member (`ownerId`, a janus account id); `visibility: team` shares it
// read-only, and an admin may feature a team persona in the catalogue.
// Deleted for good never: `deletedAt` hides it from every list while the
// conversations that started with it stay readable. `projectIds` and `voiceId`
// name documents of later modules and are stored as given.
export const personas = defineCollection({
  name: "personas",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    name: z.string().trim().min(1).max(80),
    avatarKey: z.string().max(64).nullable().default(null),
    // `assistant` until chosen: a document written before the field reads so.
    type: z.enum(personaTypes).default("assistant"),
    // An adult persona: needs `age >= 18`, a team that allows it, a member who
    // confirmed being 18 or older and an unfiltered model.
    mature: z.boolean().default(false),
    // The roleplay convention (actions, thoughts, other characters) in the
    // system prompt: always on for a companion, this switch for an assistant.
    roleplay: z.boolean().default(false),
    // How long its replies are: null reads as the default (normal, for every
    // type), see `replyLengthOf`.
    replyLength: z.enum(replyLengths).nullable().default(null),
    // How intimate it may be (mature, on an unfiltered model): null reads as
    // the default (warm), see `heatOf`.
    heat: z.enum(heats).nullable().default(null),
    // The stage a new conversation with it starts at, and whether the
    // relationship evolves through the conversation (companion only; false
    // behaves as before the feature: no stage, the persona's heat applies).
    relationshipStart: z.enum(relationshipStages).default("meeting"),
    relationshipEvolves: z.boolean().default(false),
    age: z.number().int().min(0).max(150).nullable().default(null),
    // One line; empty reads as the first sentence of the description.
    tagline: z.string().trim().max(160).default(""),
    // Everything that says who it is (role, traits, story, style…), as free
    // text; macros such as {{char}} and {{user}} are plain text here. The
    // cap leaves room for what the migration merged into it.
    description: z.string().max(30_000).default(""),
    // The setting of the conversation: its own section of the system prompt.
    scenario: z.string().max(2000).default(""),
    greeting: z.string().max(500).nullable().default(null),
    // Media keys, never URLs.
    coverKey: z.string().max(64).nullable().default(null),
    chatBackgroundKey: z.string().max(64).nullable().default(null),
    gallery: z.array(personaGalleryItem).max(MAX_GALLERY).default([]),
    defaultModelId: z.string().min(1).max(200),
    tools: personaTools.default(() => personaTools.parse({})),
    projectIds: z.array(z.string().min(1).max(64)).max(50).default([]),
    // The skills attached to it (at most 10): the ones applied when the
    // member's message matches their description. Read through `skills`.
    skillIds: z.array(z.string().min(1).max(64)).max(10).default([]),
    voiceId: z.string().max(100).nullable().default(null),
    visibility: z.enum(personaVisibilities).default("private"),
    featured: z.boolean().default(false),
    // The place among the featured, ascending; null while not featured.
    featuredRank: z.number().int().min(0).nullable().default(null),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [
    { key: { ownerId: 1, updatedAt: -1, _id: 1 }, name: "personas_owner" },
    {
      key: { visibility: 1, featured: 1, featuredRank: 1, _id: 1 },
      name: "personas_catalogue",
    },
    { key: { avatarKey: 1 }, name: "personas_avatar", sparse: true },
    { key: { "gallery.key": 1 }, name: "personas_gallery_key", sparse: true },
  ],
});

export type PersonaDocument = ReadDocumentOf<typeof personas>;
