import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";

// Guards first; every operation is the signed-in member's own.
export const voice: Resolvers = {
  Query: {
    voices: (_, { language }, ctx) => {
      requireMember(ctx);
      return ctx.services.voice.voices(language);
    },
  },
  Mutation: {
    transcribe: (_, { mediaKey }, ctx) => {
      requireMember(ctx);
      return ctx.services.voice.transcribe(mediaKey);
    },
  },
};
