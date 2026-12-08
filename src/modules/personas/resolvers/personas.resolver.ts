import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireAdmin, requireMember } from "../../../auth/guards";
import type { Draft } from "../personas.draft.rules";
import { expandMacros, taglineOf } from "../personas.prompt";
import { replyLengthOf } from "../personas.reply-length.rules";
import { shownReplyLength, shownVisibility } from "../personas.utils";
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
      return ctx.services.personas.find(id);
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
      persona.greeting
        ? expandMacros(persona.greeting, await namesOf(persona, ctx))
        : null,
    mine: (persona, _, ctx) => persona.ownerId === ctx.viewer?.id,
    visibility: (persona) => shownVisibility(persona.visibility),
    replyLength: (persona) => shownReplyLength(replyLengthOf(persona)),
    // Its own tagline, else the first sentence of its description.
    tagline: async (persona, _, ctx) => {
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
