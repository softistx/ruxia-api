import type { Resolvers } from "@/generated/graphql/resolvers";
import { requireMember } from "../../auth/guards";
import { variablesOf } from "./templates.rules";
import { shownVisibility } from "./templates.utils";

// Guards first; every operation is the signed-in member's own or a team
// template the service lets them read.
export const templates: Resolvers = {
  Query: {
    messageTemplates: (_, { scope, search }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.list(scope ?? "ALL", search);
    },
    messageTemplate: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.find(id);
    },
  },
  Mutation: {
    createMessageTemplate: (_, { input }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.create(input);
    },
    updateMessageTemplate: (_, { id, input }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.update(id, input);
    },
    deleteMessageTemplate: (_, { id }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.delete(id);
    },
    renderMessageTemplate: (_, { id, values }, ctx) => {
      requireMember(ctx);
      return ctx.services.templates.render(id, values);
    },
  },
  MessageTemplate: {
    id: (template) => String(template._id),
    visibility: (template) => shownVisibility(template.visibility),
    variables: (template) => variablesOf(template.body),
    mine: (template, _, ctx) => template.ownerId === ctx.viewer?.id,
    version: (template) => template.version,
  },
};
