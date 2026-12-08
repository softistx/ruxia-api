import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { shownVisibility } from "./skills.utils";

// Guards first; every operation is the signed-in member's own or a team skill
// the service lets them read.
export const skills: Resolvers = {
  Query: {
    skills: (_, { scope }, ctx) => {
      requireMember(ctx);
      return ctx.services.skills.list(scope ?? "ALL");
    },
    skill: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.skills.find(id);
    },
  },
  Mutation: {
    createSkill: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.skills.create(input);
    },
    updateSkill: (_, { id, input }, ctx) => {
      requireMember(ctx);
      return ctx.services.skills.update(id, input);
    },
    deleteSkill: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.skills.delete(id);
    },
    attachSkill: (_, { personaId, skillId }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.attachSkill(personaId, skillId);
    },
    detachSkill: (_, { personaId, skillId }, ctx) => {
      requireMember(ctx);
      return ctx.services.personas.detachSkill(personaId, skillId);
    },
  },
  Skill: {
    id: (skill) => String(skill._id),
    visibility: (skill) => shownVisibility(skill.visibility),
    mine: (skill, _, ctx) => skill.ownerId === ctx.viewer?.id,
    version: (skill) => skill.version,
  },
};
