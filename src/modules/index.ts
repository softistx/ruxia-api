import { mergeResolvers } from "@graphql-tools/merge";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { accounts } from "./accounts/accounts.resolver";
import { admin } from "./admin/admin.resolver";
import { auditedResolvers } from "./admin/admin.utils";
import { artifacts } from "./artifacts/artifacts.resolver";
import { attachments } from "./attachments/resolvers/attachments.resolver";
import { budgets } from "./budgets/budgets.resolver";
import { calls } from "./calls/calls.resolver";
import { callRooms } from "./calls/calls.rooms.resolver";
import { actions } from "./conversations/resolvers/actions.resolver";
import { branches } from "./conversations/resolvers/branches.resolver";
import { conversations } from "./conversations/resolvers/conversations.resolver";
import { messages } from "./conversations/resolvers/messages.resolver";
import { runs } from "./conversations/resolvers/runs.resolver";
import { integrationCallsChat } from "./integration/integration.calls.chat.resolver";
import { integrationCalls } from "./integration/integration.calls.resolver";
import { integrationMessages } from "./integration/integration.messages.resolver";
import { integration } from "./integration/integration.resolver";
import { integrationWebhooks } from "./integration/integration.webhook.resolver";
import { invitations } from "./invitations/invitations.resolver";
import { mcpServers } from "./mcp-servers/mcp-servers.resolver";
import { members } from "./members/members.resolver";
import { memory } from "./memory/memory.resolver";
import { models } from "./models/models.resolver";
import { notifications } from "./notifications/notifications.resolver";
import { personas } from "./personas/resolvers/personas.resolver";
import { projects } from "./projects/resolvers/projects.resolver";
import { skills } from "./skills/skills.resolver";
import {
  ai,
  cercles,
  direct,
  extras,
  groups,
  social,
} from "./social/resolvers";
import { studio } from "./studio/studio.resolver";
import { systemResolvers } from "./system/system.resolver";
import { templates } from "./templates/templates.resolver";
import { translationResolvers } from "./translations/translations.resolver";
import { voice } from "./voice/voice.resolver";

// The registry: every module's resolvers, merged, the administrator mutations
// recording their audit entry. A module is added here.
// The resolver files are imported directly, not through the modules' barrels:
// a barrel also exports what opens the database, and `schema:print` (run by
// `verify`, with no MongoDB) loads this file.
export const resolvers = auditedResolvers(
  mergeResolvers([
    accounts,
    admin,
    actions,
    artifacts,
    attachments,
    branches,
    budgets,
    conversations,
    ai,
    direct,
    groups,
    cercles,
    extras,
    invitations,
    mcpServers,
    members,
    memory,
    messages,
    models,
    notifications,
    personas,
    projects,
    runs,
    skills,
    social,
    studio,
    templates,
    systemResolvers,
    translationResolvers,
    voice,
    calls,
    callRooms,
    integration,
    integrationCalls,
    integrationCallsChat,
    integrationMessages,
    integrationWebhooks,
  ]) as Resolvers,
);
