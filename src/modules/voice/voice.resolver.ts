import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { SLOW_SECONDS as TRANSCRIBE_TIMEOUT_SECONDS } from "./voice.rules";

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
      // Whisper may take 130 s: more idle time for this request only.
      ctx.timeout(TRANSCRIBE_TIMEOUT_SECONDS);
      return ctx.services.voice.transcribe(mediaKey);
    },
    startVoiceSession: (_, { conversationId, reconnect }, ctx) => {
      requireMember(ctx);
      return ctx.services.voiceSessions.start(
        conversationId,
        reconnect ?? false,
      );
    },
  },
};
