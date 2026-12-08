import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../../auth/guards";
import {
  applyFieldOf,
  creativityOf,
  shownCreativity,
  shownKind,
  storedKind,
} from "../generations.utils";

// Guards first: every operation is a member's. The services decide what the
// member may read (their own generations, their persona and template).
export const generations: Resolvers = {
  Query: {
    generations: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.list(args);
    },
    generation: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.find(id);
    },
    generationTemplates: (_, __, ctx) => {
      requireMember(ctx);
      return ctx.services.generationTemplates.list();
    },
  },
  Mutation: {
    generateText: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.generate({
        ...input,
        kind: storedKind(input.kind),
        creativity: creativityOf(input.creativity),
      });
    },
    regenerateText: (_, { id, creativity }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.regenerate(
        id,
        creativity ? creativityOf(creativity) : undefined,
      );
    },
    refineText: (_, { id, instruction, creativity }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.refine(
        id,
        instruction,
        creativity ? creativityOf(creativity) : undefined,
      );
    },
    renameGeneration: (_, { id, title }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.rename(id, title);
    },
    deleteGeneration: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.remove(id);
    },
    applyGenerationToPersona: (_, args, ctx) => {
      requireMember(ctx);
      return ctx.services.generations.apply({
        id: args.generationId,
        versionIndex: args.versionIndex,
        field: applyFieldOf(args.field),
        personaId: args.personaId,
      });
    },
    createGenerationTemplate: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.generationTemplates.create({
        label: input.label,
        prompt: input.prompt,
        kind: storedKind(input.kind) ?? "text",
      });
    },
    deleteGenerationTemplate: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.generationTemplates.remove(id);
    },
  },
  Generation: {
    id: (generation) => String(generation._id),
    personaId: (generation) =>
      generation.personaId ? String(generation.personaId) : null,
    templateId: (generation) =>
      generation.templateId ? String(generation.templateId) : null,
    kind: (generation) => shownKind(generation.kind),
    creativity: (generation) => shownCreativity(generation.creativity),
    versions: (generation) =>
      generation.versions.map((version, index) => ({ ...version, index })),
  },
};
