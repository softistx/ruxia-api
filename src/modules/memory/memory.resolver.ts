import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { graphqlKindOf, kindOf } from "./memory.utils";

// Guards first; every operation is the signed-in member's own memory.
export const memory: Resolvers = {
  Query: {
    memoryItems: (_, { personaId, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.list(personaId, kindOf(kind));
    },
  },
  Mutation: {
    addMemoryItem: (_, { personaId, text, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.add(
        personaId,
        text,
        "user",
        kindOf(kind ?? "FACT"),
      );
    },
    updateMemoryItem: (_, { id, text, kind }, ctx) => {
      requireMember(ctx);
      return ctx.services.memory.update(id, text, kindOf(kind));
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
    kind: (item) => graphqlKindOf(item.kind),
  },
};
