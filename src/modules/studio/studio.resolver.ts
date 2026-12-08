import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { shownFields, shownKind } from "./studio.utils";

// Guards first; every operation is the signed-in member's own draft.
export const studio: Resolvers = {
  Query: {
    studioDrafts: (_, { kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.list(kind);
    },
    studioDraft: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.find(id);
    },
  },
  Mutation: {
    createStudioDraft: (_, { kind, brief }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.create(kind, brief);
    },
    regenerateStudioDraft: (_, { id, field, instruction }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.regenerate(id, field, instruction);
    },
    updateStudioDraft: (_, { id, input }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.update(id, input);
    },
    deleteStudioDraft: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.studio.delete(id);
    },
    saveStudioDraft: async (_, { id }, ctx) => {
      requireMember(ctx);
      const saved = await ctx.services.studio.save(id);
      return { kind: shownKind(saved.kind), id: saved.id };
    },
  },
  StudioDraft: {
    id: (draft) => String(draft._id),
    kind: (draft) => shownKind(draft.kind),
    fields: (draft) => shownFields(draft.fields),
    version: (draft) => draft.version,
  },
};
