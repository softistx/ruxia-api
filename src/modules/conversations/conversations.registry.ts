import type { AgentObserver } from "@softistx/ai-core";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import type { Background } from "../../shared/background";
import type { RestoreWindow } from "../../shared/retention";
import type { ModelAdapters } from "./conversations.adapters";
import type { ConversationErasure } from "./conversations.erase";
import type {
  ConversationActionTools,
  ConversationArtifacts,
  ConversationAttachments,
  ConversationBudgets,
  ConversationMcp,
  ConversationMemory,
  ConversationModels,
  ConversationNicknames,
  ConversationPersonas,
  ConversationProjectLookup,
  ConversationProjects,
  ConversationSkills,
} from "./conversations.integrity";
import type { ConversationsRuntime } from "./conversations.runtime";
import type { WebSearchTools } from "./conversations.web-search";
import { ActionsService } from "./services/actions.service";
import { BranchesService } from "./services/branches.service";
import { CompanionService } from "./services/companion.service";
import { ConversationsService } from "./services/conversations.service";
import { type ExportBucket, ExportsService } from "./services/exports.service";
import { IdleService } from "./services/idle.service";
import { MarksService } from "./services/marks.service";
import { MessageDeletionService } from "./services/message-deletion.service";
import { MessagesService } from "./services/messages.service";
import { ReactionsService } from "./services/reactions.service";
import { RelationshipService } from "./services/relationship.service";
import { RunMessagesService } from "./services/run-messages.service";
import { RunsService } from "./services/runs.service";
import { SEARCH_CAP, SearchService } from "./services/search.service";
import { SkillUseService } from "./services/skill-use.service";
import { TitlesService } from "./services/titles.service";

// What the conversations' services are wired from (the registry passes every
// port, none is defaulted). `warn` names its source.
export type ConversationsDeps = {
  mongo: AppMongo;
  viewer: Viewer | null;
  models: ConversationModels;
  budgets: ConversationBudgets;
  personas: ConversationPersonas;
  nicknames: ConversationNicknames;
  attachments: ConversationAttachments;
  memory: ConversationMemory;
  skills: ConversationSkills;
  artifacts: ConversationArtifacts;
  projects: ConversationProjects;
  mcp: ConversationMcp;
  projectLookup: ConversationProjectLookup;
  // The tools a proposed action is looked up in when it is confirmed.
  actionTools: ConversationActionTools;
  adapters: ModelAdapters;
  webSearch: WebSearchTools;
  titleModelId: string;
  // How long a deleted conversation can be restored (the purge delay).
  restoreWindowMs: RestoreWindow;
  runtime: ConversationsRuntime;
  observers: readonly AgentObserver[];
  background: Background;
  sends: Throttle["sends"];
  // "Mode Play" (the Play Store app): no unfiltered model.
  play: boolean;
  // The private bucket the exports are stored in.
  media: ExportBucket;
  exports: Throttle["exports"];
  // A companion reset: its limit, and what erases a conversation's content.
  resets: Throttle["resets"];
  erasure: ConversationErasure;
  warn: (name: string, message: string) => void;
  now: () => Date;
};

// What the services share, built first.
type Shared = {
  conversations: ConversationsService;
  messages: MessagesService;
  runMessages: RunMessagesService;
  idle: IdleService;
  actions: ActionsService;
};

// The titles and the runs, which need the shared services and the model ports.
function runServices(deps: ConversationsDeps, shared: Shared) {
  const { mongo, viewer, models, personas, now } = deps;
  const titles = new TitlesService(
    mongo,
    models,
    deps.adapters,
    deps.titleModelId,
    (message) => deps.warn("titles", message),
    now,
  );
  const relationship = new RelationshipService(
    mongo,
    shared.conversations,
    shared.messages,
    shared.idle,
    deps.adapters,
    (message) => deps.warn("relationship", message),
    viewer,
    now,
  );
  const skillUse = new SkillUseService(
    mongo,
    deps.skills,
    models,
    deps.adapters,
    deps.titleModelId,
    (message) => deps.warn("skills", message),
    now,
  );
  const runs = new RunsService(
    {
      ...shared,
      titles,
      relationship,
      skillUse,
      models,
      budgets: deps.budgets,
      personas,
      nicknames: deps.nicknames,
      attachments: deps.attachments,
      memory: deps.memory,
      artifacts: deps.artifacts,
      projects: deps.projects,
      mcp: deps.mcp,
      adapters: deps.adapters,
      webSearch: deps.webSearch,
      runtime: deps.runtime,
      observers: deps.observers,
      background: deps.background,
      sends: deps.sends,
      play: deps.play,
      warn: (message) => deps.warn("runs", message),
      now,
    },
    viewer,
  );
  return { titles, runs, relationship };
}

// The conversations' services for one request, wired to each other.
export function conversationsServices(deps: ConversationsDeps) {
  const { mongo, viewer, models, personas, now } = deps;
  const messages = new MessagesService(mongo, viewer, now);
  const runMessages = new RunMessagesService(
    mongo,
    viewer,
    now,
    deps.attachments,
  );
  const idle = new IdleService(deps.runtime, runMessages);
  const conversations = new ConversationsService(
    mongo,
    models,
    personas,
    deps.projectLookup,
    viewer,
    now,
    idle,
    deps.restoreWindowMs,
  );
  const actions = new ActionsService(
    mongo,
    conversations,
    deps.actionTools,
    viewer,
    now,
  );
  const shared = { conversations, messages, runMessages, idle, actions };
  return {
    conversations,
    actions,
    messages,
    runMessages,
    ...runServices(deps, shared),
    search: new SearchService(mongo, conversations, viewer, SEARCH_CAP),
    marks: new MarksService(mongo, conversations, viewer, now),
    branches: new BranchesService(
      mongo,
      conversations,
      messages,
      viewer,
      now,
      idle,
    ),
    reactions: new ReactionsService(
      mongo,
      conversations,
      messages,
      viewer,
      now,
    ),
    deletion: new MessageDeletionService(
      mongo,
      conversations,
      messages,
      idle,
      viewer,
      now,
      deps.restoreWindowMs,
    ),
    companion: new CompanionService(
      mongo,
      conversations,
      personas,
      models,
      deps.memory,
      deps.erasure,
      idle,
      deps.resets,
      viewer,
      now,
    ),
    exports: new ExportsService(
      mongo,
      conversations,
      messages,
      deps.media,
      deps.exports,
      viewer,
      (message) => deps.warn("exports", message),
      now,
    ),
  };
}
