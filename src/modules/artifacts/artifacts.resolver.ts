import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";

// Guards first; every operation is the signed-in member's own artifacts.
export const artifacts: Resolvers = {
  Query: {
    artifact: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.artifacts.find(id);
    },
    conversationArtifacts: (_, { conversationId }, ctx) => {
      requireMember(ctx);
      return ctx.services.artifacts.ofConversation(conversationId);
    },
  },
  Artifact: {
    id: (artifact) => String(artifact._id),
    conversationId: (artifact) => String(artifact.conversationId),
    messageId: (artifact) => String(artifact.messageId),
    kind: (artifact) =>
      artifact.kind.toUpperCase() as Uppercase<typeof artifact.kind>,
    latestVersion: (artifact) => artifact.latest,
  },
  ArtifactVersion: {
    messageId: (version) => String(version.messageId),
  },
};
