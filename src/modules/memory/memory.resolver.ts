import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";

// Guards first; every operation is the signed-in member's own memory.
export const memory: Resolvers = {
  Query: {
    memoryItems: (_, { personaId, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.list(
        personaId,
        kind === "MOMENT" ? "moment" : kind === "FACT" ? "fact" : undefined,
      );
    },
  },
  Mutation: {
    addMemoryItem: (_, { personaId, text, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.add(
        personaId,
        text,
        "user",
        kind === "MOMENT" ? "moment" : "fact",
      );
    },
    updateMemoryItem: (_, { id, text, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.update(
        id,
        text,
        kind === "MOMENT" ? "moment" : kind === "FACT" ? "fact" : undefined,
      );
    },
    deleteMemoryItem: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.delete(id);
    },
    clearMemory: (_, { personaId }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.clear(personaId);
    },
  },
  MemoryItem: {
    id: (item) => String(item._id),
    personaId: (item) => String(item.personaId),
    source: (item) => (item.source === "model" ? "MODEL" : "USER"),
    kind: (item) => (item.kind === "moment" ? "MOMENT" : "FACT"),
  },
};
