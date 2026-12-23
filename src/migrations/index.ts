import type { Migration } from "@softistx/mongo/migrations";
import { authErrors } from "./2026-11-25-auth-errors.migration";
import { baselineTexts } from "./2026-11-25-baseline-texts.migration";
import { membersErrors } from "./2026-11-25-members-errors.migration";
import { modelsErrors } from "./2026-11-25-models-errors.migration";
import { modelsSeed } from "./2026-11-25-models-seed.migration";
import { personasErrors } from "./2026-11-25-personas-errors.migration";
import { conversationsErrors } from "./2026-11-26-conversations-errors.migration";
import { messagesErrors } from "./2026-11-27-messages-errors.migration";
import { budgetsErrors } from "./2026-11-28-budgets-errors.migration";
import { attachmentsErrors } from "./2026-11-29-attachments-errors.migration";
import { memoryErrors } from "./2026-11-30-memory-errors.migration";
import { projectsErrors } from "./2026-12-01-projects-errors.migration";
import { mcpServersErrors } from "./2026-12-02-mcp-servers-errors.migration";
import { artifactsErrors } from "./2026-12-03-artifacts-errors.migration";
import { voiceErrors } from "./2026-12-04-voice-errors.migration";
import { adminErrors } from "./2026-12-05-admin-errors.migration";
import { aiAssistErrors } from "./2026-12-06-ai-assist-errors.migration";
import { attachmentsPdfErrors } from "./2026-12-06-attachments-pdf-errors.migration";
import { cerclesErrors } from "./2026-12-06-cercles-errors.migration";
import { membersClavixProfile } from "./2026-12-06-members-clavix-profile.migration";
import { socialExtrasErrors } from "./2026-12-06-social-extras-errors.migration";
import { voiceSessionsErrors } from "./2026-12-06-voice-sessions-errors.migration";
import { personasMatureErrors } from "./2026-12-07-personas-mature-errors.migration";
import { splitPersonas } from "./2026-12-07-split-personas.migration";
import { callsErrors } from "./2026-12-08-calls-errors.migration";
import { messagesDeleteErrors } from "./2026-12-08-messages-delete-errors.migration";
import { personasDescription } from "./2026-12-09-personas-description.migration";
import { personasGallery } from "./2026-12-10-personas-gallery.migration";
import { conversationsScenario } from "./2026-12-11-conversations-scenario.migration";
import { personasRoleplay } from "./2026-12-12-personas-roleplay.migration";
import { companionErrors } from "./2026-12-13-companion-errors.migration";
import { conversationsCompanion } from "./2026-12-13-conversations-companion.migration";
import { matureGateErrors } from "./2026-12-14-mature-gate-errors.migration";
import { memoryFullMessage } from "./2026-12-15-memory-full-message.migration";
import { memoryKind } from "./2026-12-15-memory-kind.migration";
import { memoryMinorContent } from "./2026-12-16-memory-minor-content.migration";
import { modelsShortLabels } from "./2026-12-17-models-short-labels.migration";
import { personaDraftsErrors } from "./2026-12-18-persona-drafts-errors.migration";
import { personasHeat } from "./2026-12-19-personas-heat.migration";
import { clavixSubs } from "./2026-12-20-clavix-subs.migration";
import { invitationsEmailMismatch } from "./2026-12-21-invitations-email-mismatch.migration";
import { generationTemplates } from "./2026-12-22-generation-templates.migration";
import { generationsErrors } from "./2026-12-22-generations-errors.migration";
import { conversationsDeletedPersonas } from "./2026-12-23-conversations-deleted-personas.migration";
import { voiceNoSpeech } from "./2026-12-24-voice-no-speech.migration";
import { modelsSamplers } from "./2026-12-25-models-samplers.migration";
import { modelsVote } from "./2026-12-26-models-vote.migration";
import { relationship } from "./2026-12-27-relationship.migration";
import { socialErrors } from "./2026-12-28-social-errors.migration";
import { directErrors } from "./2026-12-29-direct-errors.migration";
import { notificationsErrors } from "./2026-12-30-notifications-errors.migration";
import { groupsErrors } from "./2026-12-31-groups-errors.migration";
import { callsHistoryErrors } from "./2027-01-01-calls-history-errors.migration";
import { refocusDelete } from "./2027-01-02-refocus-delete.migration";
import { skillsErrors } from "./2027-01-03-skills-errors.migration";
import { templatesErrors } from "./2027-01-04-templates-errors.migration";
import { companionsRestore } from "./2027-01-05-companions-restore.migration";
import { studioErrors } from "./2027-01-06-studio-errors.migration";
import { communitiesWording } from "./2027-01-07-communities-wording.migration";
import { integrationErrors } from "./2027-01-08-integration-errors.migration";
import { integrationCallsErrors } from "./2027-01-09-integration-calls-errors.migration";
import { integrationMessagesErrors } from "./2027-01-10-integration-messages-errors.migration";
import { integrationWebhookErrors } from "./2027-01-11-integration-webhook-errors.migration";
import { integrationClassErrors } from "./2027-01-12-integration-class-errors.migration";
import { integrationFloorErrors } from "./2027-01-13-integration-floor-errors.migration";
import { integrationPresenceErrors } from "./2027-01-14-integration-presence-errors.migration";
import { integrationChatErrors } from "./2027-01-15-integration-chat-errors.migration";
import { integrationMachineErrors } from "./2027-01-16-integration-machine-errors.migration";
import { modelsClaude56 } from "./2027-01-17-models-claude-5-6.migration";
import { callRoomsErrors } from "./2027-01-18-call-rooms-errors.migration";
import { callShareErrors } from "./2027-01-19-call-share-errors.migration";
import { callTranscriptionErrors } from "./2027-01-20-call-transcription-errors.migration";
import { callAssistantErrors } from "./2027-01-21-call-assistant-errors.migration";

// Every data migration, in execution order. A migration only grows: a new one
// is appended, none is edited once it ran.
export const migrations: Migration[] = [
  baselineTexts,
  authErrors,
  membersErrors,
  modelsErrors,
  modelsSeed,
  personasErrors,
  conversationsErrors,
  messagesErrors,
  budgetsErrors,
  attachmentsErrors,
  memoryErrors,
  projectsErrors,
  mcpServersErrors,
  artifactsErrors,
  voiceErrors,
  adminErrors,
  attachmentsPdfErrors,
  personasMatureErrors,
  messagesDeleteErrors,
  personasDescription,
  personasGallery,
  conversationsScenario,
  personasRoleplay,
  companionErrors,
  conversationsCompanion,
  matureGateErrors,
  memoryKind,
  memoryFullMessage,
  memoryMinorContent,
  modelsShortLabels,
  personaDraftsErrors,
  personasHeat,
  clavixSubs,
  invitationsEmailMismatch,
  generationsErrors,
  generationTemplates,
  conversationsDeletedPersonas,
  voiceNoSpeech,
  modelsSamplers,
  modelsVote,
  relationship,
  socialErrors,
  directErrors,
  notificationsErrors,
  groupsErrors,
  cerclesErrors,
  aiAssistErrors,
  socialExtrasErrors,
  membersClavixProfile,
  voiceSessionsErrors,
  splitPersonas,
  callsErrors,
  callsHistoryErrors,
  refocusDelete,
  skillsErrors,
  templatesErrors,
  companionsRestore,
  studioErrors,
  communitiesWording,
  integrationErrors,
  integrationCallsErrors,
  integrationMessagesErrors,
  integrationWebhookErrors,
  integrationClassErrors,
  integrationFloorErrors,
  integrationPresenceErrors,
  integrationChatErrors,
  integrationMachineErrors,
  modelsClaude56,
  callRoomsErrors,
  callShareErrors,
  callTranscriptionErrors,
  callAssistantErrors,
];
