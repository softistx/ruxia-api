// The collections of the one database (`ruxia`): no tenancy. src/config/db.ts
// wires this module object, and `bun run db:sync` syncs exactly these, then
// janus's own collections (`syncMongoAdapter`, `syncMongoInvitations`), which
// janus-mongo defines itself and so are not wired here. A module adds its
// collections here as it lands.

export { roleLocks } from "../auth/roles.model";
export { adminSettings, auditLog } from "./admin/admin.model";
export { artifacts } from "./artifacts/artifacts.model";
export { attachments } from "./attachments/attachments.model";
export {
  budgetAlerts,
  budgetSettings,
  memberBudgets,
} from "./budgets/budgets.model";
export { callAssistantTurns } from "./calls/calls.assistant.turns.model";
export { calls } from "./calls/calls.model";
export { callRooms } from "./calls/calls.rooms.model";
export { callTranscripts } from "./calls/calls.transcripts.model";
export {
  conversationExports,
  conversations,
  messages,
  proposedActions,
  spend,
} from "./conversations/models";
export { integrationCallMessages } from "./integration/integration.calls.chat.model";
export { integrationCalls } from "./integration/integration.calls.model";
export {
  integrationConversations,
  integrationMessages,
} from "./integration/integration.messages.model";
export {
  integrationApps,
  integrationKeys,
} from "./integration/integration.model";
export { integrationWebhookDeliveries } from "./integration/integration.webhook.model";
export { mcpServers } from "./mcp-servers/mcp-servers.model";
export { members } from "./members/members.model";
export { memoryItems } from "./memory/memory.model";
export { models } from "./models/models.model";
export { notifyDigests } from "./notifications/notifications.model";
export {
  personaAvatars,
  personaNicknames,
  personas,
} from "./personas/models";
export { chunks, projectDocuments, projects } from "./projects/models";
export { skills } from "./skills/skills.model";
export {
  aiSettings,
  blocks,
  cercleChannels,
  cercles,
  directConversations,
  directMessages,
  friendLinks,
  friendships,
  groupMemories,
  groups,
  messageSearch,
  messageTranslations,
  polls,
  pollVotes,
  presenceSettings,
  profiles,
  reports,
  scheduledMessages,
} from "./social/models";
export { studioDrafts } from "./studio/studio.model";
export { messageTemplates } from "./templates/templates.model";
export { translations } from "./translations/translations.model";
export { voiceClips } from "./voice/voice.model";
export { voiceSessions } from "./voice/voice.sessions.model";
