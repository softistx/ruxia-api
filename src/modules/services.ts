import DataLoader from "dataloader";
import { appMongo } from "../config/db";
import { mcpHeaderSealer, mcpHostPolicy } from "../config/mcp";
import { serverWebhookSealer } from "../config/webhooks";
import { i18n } from "../i18n";
import { TeamDefaults } from "./admin";
import { ArtifactsService } from "./artifacts";
import { IntegrationCallsChat } from "./integration/integration.calls.chat.service";
import { IntegrationCallsService } from "./integration/integration.calls.service";
import { IntegrationMessagesService } from "./integration/integration.messages.service";
import { IntegrationService } from "./integration/integration.service";
import { IntegrationWebhookService } from "./integration/integration.webhook.service";
import { McpServersService } from "./mcp-servers";
import { MembersService } from "./members";
import { MemoryService } from "./memory";
import { ModelsService } from "./models";
import { budgetsSide } from "./sides/budgets.side";
import { callSides } from "./sides/calls.side";
import { chatSide } from "./sides/chat.side";
import { avatarMaturity, type ServiceDeps, statusWarning } from "./sides/deps";
import { draftsSide } from "./sides/drafts.side";
import { notificationsSide } from "./sides/notifications.side";
import { personasSide } from "./sides/personas.side";
import { projectLoaders, projectsSide } from "./sides/projects.side";
import { socialSide } from "./sides/social.side";
import { studioSide } from "./sides/studio.side";
import { teamSide } from "./sides/team.side";
import { voiceSide } from "./sides/voice.side";
import { SkillsService } from "./skills";
import { MessageTemplatesService } from "./templates";
import { loadedCatalogues, TranslationsService } from "./translations";

export { avatarMaturity, type ServiceDeps };

// What a request builds anew, so none is shared between requests: the
// services over janus, with the request's own limit (bound to its client
// address). Modules join with their slices.
export function services(deps: ServiceDeps) {
  const limit = deps.throttle.client(deps.clientIp);
  const members = new MembersService(
    appMongo,
    deps.auth,
    deps.viewer,
    deps.clavixProfiles,
  );
  // The team's settings the other modules read: the purge delay and the
  // default model.
  const teamDefaults = new TeamDefaults(appMongo);
  const owners = new DataLoader((ids: readonly string[]) =>
    members.namesOf(ids),
  );
  const modelCatalogue = new ModelsService(appMongo, deps.statuses, (message) =>
    statusWarning("status", message),
  );
  const { projects, documents } = projectsSide(deps);
  const mcpServers = new McpServersService(
    appMongo,
    deps.mcp,
    mcpHeaderSealer,
    mcpHostPolicy,
    deps.viewer,
    (message) => statusWarning("mcp", message),
  );
  const skills = new SkillsService(appMongo, deps.viewer);
  const templates = new MessageTemplatesService(appMongo, deps.viewer);
  const { personas, nicknames } = personasSide(deps, {
    members,
    teamDefaults,
    owners,
    modelCatalogue,
    projects,
    mcpServers,
    skills,
  });
  const budgets = budgetsSide(deps, members);
  const writers = { modelCatalogue, teamDefaults, budgets, personas };
  const drafts = draftsSide(deps, writers);
  const studio = studioSide(deps, { ...writers, skills, templates });
  const { notices, notifications } = notificationsSide(deps);
  const social = socialSide(deps, {
    members,
    throttle: deps.throttle,
    notices,
    modelCatalogue,
    budgets,
    cercleQuota: () => teamDefaults.cercleQuota(),
  });
  const memory = new MemoryService(appMongo, personas, members, deps.viewer);
  const chat = chatSide(
    deps,
    modelCatalogue,
    budgets,
    personas,
    nicknames,
    memory,
    mcpServers,
    projects,
    skills,
  );
  // The artifacts' reads need the member's conversations, which the chat side
  // built with the artifacts' run service: two services, one collection.
  const artifacts = new ArtifactsService(
    appMongo,
    chat.conversations,
    deps.viewer,
  );
  const { voice, speech, sessions } = voiceSide(deps, chat);
  return {
    integrations: new IntegrationService({
      mongo: appMongo,
      limit: deps.throttle.integrations,
      now: deps.now,
    }),
    integrationCalls: new IntegrationCallsService({
      mongo: appMongo,
      wavix: deps.wavix,
      events: deps.webhookEvents,
      live: deps.callLiveEvents,
      access: deps.liveAccess,
      relay: deps.relayAdmin,
      relayEvents: deps.relayEvents,
      warn: (message) => console.warn(message),
      classMax: deps.classMaxParticipants,
      now: deps.now,
    }),
    integrationCallsChat: new IntegrationCallsChat({
      mongo: appMongo,
      live: deps.callLiveEvents,
      warn: (message) => console.warn(message),
      now: deps.now,
    }),
    integrationMessages: new IntegrationMessagesService({
      mongo: appMongo,
      events: deps.webhookEvents,
      now: deps.now,
    }),
    integrationWebhooks: new IntegrationWebhookService({
      mongo: appMongo,
      sealer: serverWebhookSealer,
      events: deps.webhookEvents,
      dev: deps.webhookDev,
      now: deps.now,
    }),
    ...callSides(deps, social, {
      notices,
      throttle: deps.throttle,
      names: (ids) => members.namesOf(ids),
      modelCatalogue,
      budgets,
    }),
    members,
    teamDefaults,
    ...teamSide(deps, {
      members,
      budgets,
      modelCatalogue,
      teamDefaults,
      limit,
      social,
    }),
    models: modelCatalogue,
    budgets,
    personas,
    drafts,
    studio,
    nicknames,
    memory,
    skills,
    templates,
    profiles: social.profiles,
    friends: social.friends,
    blocks: social.blocks,
    friendLinks: social.friendLinks,
    notifications,
    direct: social.direct,
    polls: social.polls,
    scheduled: social.scheduled,
    globalSearch: social.search,
    voiceClips: social.clips,
    groups: social.groups,
    cercles: social.cercles,
    reports: social.reports,
    groupMessages: social.groupMessages,
    groupPersonas: social.groupPersonas,
    aiSettings: social.aiSettings,
    aiAssist: social.aiAssist,
    aiRunner: social.aiRunner,
    presence: social.presence,
    callAssistantCaptions: social.assistantCaptions,
    directEvents: social.directEvents,
    artifacts,
    voice,
    voiceSessions: sessions,
    speech,
    mcpServers,
    projects,
    documents,
    projectLoaders: projectLoaders(documents, personas),
    ...chat,
    translations: new TranslationsService(loadedCatalogues, () =>
      i18n.language(),
    ),
  };
}

export type Services = ReturnType<typeof services>;
