import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  requireAdmin,
  requireMember,
  requireSuperAdmin,
} from "../../../auth/guards";
import type { Draft } from "../personas.draft.rules";
import { heatOf } from "../personas.heat.rules";
import { expandMacros, taglineOf } from "../personas.prompt";
import { replyLengthOf } from "../personas.reply-length.rules";
import {
  evolvesOf,
  mediaRolesOf,
  shownHeat,
  shownReplyLength,
  shownStage,
  shownType,
  shownVisibility,
  storedType,
} from "../personas.utils";
import { namesOf } from "./support";

const creativityOf = (creativity: string | null | undefined) =>
  creativity === "FAITHFUL"
    ? "faithful"
    : creativity === "CREATIVE"
      ? "creative"
      : "balanced";

// A draft as the schema names its enums.
const shownDraft = (draft: Draft) => ({
  ...draft,
  suggestedType: shownType(draft.suggestedType),
  suggestedReplyLength: shownReplyLength(draft.suggestedReplyLength),
});

// Guards first: every operation is a member's, the featuring the admin's. The
// service decides what the member may read (their own and the team's).
export const personas: Resolvers = {
  Query: {
    personas: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.list(args);
    },
    persona: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.view(id);
    },
    catalogue: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.catalogue(args);
    },
  },
  Mutation: {
    createPersona: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.create(input);
    },
    updatePersona: (_, { id, input }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.update(id, input);
    },
    generatePersonaDraft: async (_, { input }, ctx) => {
      requireMember(ctx);
      return shownDraft(
        await ctx.services.drafts.generate({
          prompt: input.prompt,
          type: storedType(input.type),
          mature: input.mature,
          creativity: creativityOf(input.creativity),
          previousDraft: input.previousDraft ?? null,
          instruction: input.instruction ?? null,
        }),
      );
    },
    improvePersonaDraft: async (_, { input }, ctx) => {
      requireMember(ctx);
      return shownDraft(
        await ctx.services.drafts.improve({
          personaId: input.personaId,
          instruction: input.instruction,
          creativity: creativityOf(input.creativity),
        }),
      );
    },
    duplicatePersona: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.duplicate(id);
    },
    deletePersona: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.remove(id);
    },
    setPersonaNickname: (_, { personaId, nickname }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.setNickname(personaId, nickname);
    },
    addPersonaGalleryItems: (_, { personaId, items }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.personas.gallery.add(personaId, items);
    },
    reorderPersonaGallery: (_, { personaId, ids }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.personas.gallery.reorder(personaId, ids);
    },
    updatePersonaGalleryItem: (_, { personaId, itemId, input }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.personas.gallery.update(personaId, itemId, input);
    },
    removePersonaGalleryItem: (_, { personaId, itemId }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.personas.gallery.remove(personaId, itemId);
    },
    setPersonaMediaRole: (_, { personaId, role, itemId }, ctx) => {
      requireSuperAdmin(ctx);
      return ctx.services.personas.gallery.setRole(personaId, role, itemId);
    },
    setPersonaFeatured: (_, { id, featured }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.personas.setFeatured(id, featured);
    },
    reorderFeatured: (_, { ids }, ctx) => {
      requireAdmin(ctx);
      return ctx.services.personas.reorderFeatured(ids);
    },
  },
  Persona: {
    id: (persona) => String(persona._id),
    owner: (persona, _, ctx) => ctx.services.personas.ownerOf(persona.ownerId),
    myNickname: (persona, _, ctx) =>
      ctx.services.nicknames.of(String(persona._id)),
    // What the member reads: the macros replaced, never the raw text.
    greetingShown: async (persona, _, ctx) =>
      persona.greeting && !(await ctx.services.personas.sealed(persona))
        ? expandMacros(persona.greeting, await namesOf(persona, ctx))
        : null,
    // A mature persona the viewer may not open keeps its name only: its
    // profile texts and avatar are closed with its pictures.
    greeting: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? null : persona.greeting,
    description: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? "" : persona.description,
    scenario: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? "" : persona.scenario,
    avatarKey: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? null : persona.avatarKey,
    // Its age goes with the rest of the profile: a mature persona is 18 or more.
    age: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? null : persona.age,
    // A mature persona the viewer may not open shows none of its pictures.
    gallery: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona))
        ? []
        : persona.gallery.map((item, position) => ({ ...item, position })),
    mediaRoles: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona))
        ? {
            avatarItemId: null,
            coverItemId: null,
            chatBackgroundItemId: null,
          }
        : mediaRolesOf(persona),
    coverKey: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona)) ? null : persona.coverKey,
    chatBackgroundKey: async (persona, _, ctx) =>
      (await ctx.services.personas.sealed(persona))
        ? null
        : persona.chatBackgroundKey,
    mine: (persona, _, ctx) => persona.ownerId === ctx.viewer?.id,
    visibility: (persona) => shownVisibility(persona.visibility),
    type: (persona) => shownType(persona.type),
    replyLength: (persona) => shownReplyLength(replyLengthOf(persona)),
    heat: (persona) => shownHeat(heatOf(persona)),
    relationshipStart: (persona) => shownStage(persona.relationshipStart),
    relationshipEvolves: (persona) => evolvesOf(persona),
    // Its own tagline, else the first sentence of its description.
    tagline: async (persona, _, ctx) => {
      if (await ctx.services.personas.sealed(persona)) return "";
      const names = await namesOf(persona, ctx);
      return taglineOf(
        expandMacros(persona.tagline, names),
        expandMacros(persona.description, names),
      );
    },
    // What points at the owner's own things (their projects, their MCP
    // servers) is the owner's to read: a member who reads a TEAM persona sees
    // none.
    projectIds: (persona, _, ctx) =>
      persona.ownerId === ctx.viewer?.id ? persona.projectIds : [],
    skillIds: (persona, _, ctx) =>
      persona.ownerId === ctx.viewer?.id ? persona.skillIds : [],
    skills: (persona, _, ctx) =>
      persona.ownerId === ctx.viewer?.id
        ? ctx.services.personas.attachedSkills(persona)
        : [],
    tools: (persona, _, ctx) =>
      persona.ownerId === ctx.viewer?.id
        ? persona.tools
        : { ...persona.tools, mcpServerIds: [] },
  },
};
