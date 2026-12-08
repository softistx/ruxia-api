import type { AgentObserver, ModelAdapter } from "@softistx/ai-core";
import { fakeModel, type Script } from "@softistx/ai-testing";

// Adapters for specs: every model answers with the same scripted fake (an
// empty script by default, which fails any call), so no provider is reached.
export function fakeAdapters(script: Script = []): ModelAdapters & {
  models: ModelAdapter[];
} {
  const models: ModelAdapter[] = [];
  return {
    models,
    adapterFor: () => {
      const model = fakeModel(script);
      models.push(model);
      return model;
    },
  };
}

import type { MediaBucket } from "@softistx/alxia-media";
import { appMongo } from "../src/config/db";
import { type Throttle, unthrottled } from "../src/limits/throttle";
import {
  AdminSettingsService,
  AuditService,
  TeamDefaults,
} from "../src/modules/admin";
import {
  ArtifactsPurge,
  ArtifactsRunsService,
  ArtifactsService,
} from "../src/modules/artifacts";
import {
  AttachmentsPurge,
  AttachmentsService,
  type AudioTranscriber,
} from "../src/modules/attachments";
import { type AlertHook, BudgetsService, noPush } from "../src/modules/budgets";
import {
  ActionsService,
  BranchesService,
  CompanionService,
  ConversationEraser,
  type ConversationErasure,
  type ConversationsRuntime,
  ConversationsService,
  combinedActionTools,
  type ExportBucket,
  ExportsService,
  IdleService,
  MarksService,
  MessageDeletionService,
  MessagesService,
  type ModelAdapters,
  PersonaConversationsService,
  ReactionsService,
  RelationshipService,
  RunMessagesService,
  RunsService,
  SEARCH_CAP,
  SearchService,
  SkillUseService,
  SpendService,
  TitlesService,
  type WebSearchTools,
} from "../src/modules/conversations";
import { type McpConnector, mcpActionTools } from "../src/modules/mcp-servers";
import { MembersService } from "../src/modules/members";
import { MemoryService, memoryActionTools } from "../src/modules/memory";
import {
  ModelsService,
  noStatuses,
  type StatusStore,
} from "../src/modules/models";
import {
  AvatarsService,
  NicknamesService,
  PersonasService,
} from "../src/modules/personas";
import {
  DocumentsService,
  ProjectSearchService,
  ProjectsService,
} from "../src/modules/projects";
import { SkillsService } from "../src/modules/skills";
import { MessageTemplatesService } from "../src/modules/templates";
import { adaptersByModel } from "./ai";
// A member's conversation services for specs, over a real account: the
// conversations, messages and personas services of one viewer.
import { type authApp, signedInAccount } from "./auth";
import { sessionViewer } from "./execute";
import { avatarMaturityOf, maturityOf } from "./maturity";
import { mcpServiceOf, noMcpConnector } from "./mcp";
import { memoryBucket } from "./media";
import { specProfiles } from "./profiles";
import { noWebSearch } from "./web-search";

export const sonnet = "claude-sonnet-5-5";

type MemberOptions = {
  role?: "admin" | "member";
  name?: string;
  now?: () => Date;
  // The models the runs call (no scripted answer by default).
  adapters?: ModelAdapters;
  // The search an Ollama model is offered (none by default).
  webSearch?: WebSearchTools;
  // The runs' host (the kit's by default: `kit.runtime`).
  runtime?: ConversationsRuntime;
  sends?: Throttle["sends"];
  // What hears a voice message (nothing heard by default).
  transcriber?: AudioTranscriber;
  play?: boolean;
  // The cheap model that titles, a catalogue id.
  titleModelId?: string;
  observers?: readonly AgentObserver[];
  warn?: (message: string) => void;
  // The bucket the exports go to (a memory one by default).
  media?: ExportBucket | MediaBucket;
  exports?: Throttle["exports"];
  resets?: Throttle["resets"];
  // Wraps the companion reset's erasure: a spec runs a step between its
  // write and its erasure.
  erasure?: (real: ConversationErasure) => ConversationErasure;
  // The Ollama probe's cached answer (none: Ollama is offline).
  statuses?: StatusStore;
  // The MCP servers' connector (fail-closed by default: no tool).
  mcp?: McpConnector;
  // The maturity answers, read at each call: a spec flips them mid-way.
  maturity?: { allowed?: boolean; confirmed?: boolean };
};

type Kit = ReturnType<typeof authApp>;
type SessionViewer = Awaited<ReturnType<typeof sessionViewer>>;

// The services every other one is built on, for one viewer.
function coreOf(kit: Kit, options: MemberOptions, viewer: SessionViewer) {
  const models = new ModelsService(
    appMongo,
    options.statuses ?? noStatuses,
    () => {},
  );
  const now = options.now ?? (() => new Date());
  const teamDefaults = new TeamDefaults(appMongo);
  const projects = new ProjectsService(
    appMongo,
    viewer,
    now,
    teamDefaults.restoreWindowMs,
  );
  const mcpServers = mcpServiceOf(viewer, options.mcp ?? noMcpConnector, {
    warn: options.warn ?? (() => {}),
  });
  const personas = new PersonasService(
    appMongo,
    models,
    new AvatarsService(appMongo, avatarMaturityOf(options.maturity)),
    projects,
    mcpServers,
    new SkillsService(appMongo, viewer),
    viewer,
    async (id) => ({ id, name: options.name ?? "Ada" }),
    () => teamDefaults.defaultModelId(),
    maturityOf(options.maturity),
    new NicknamesService(appMongo, viewer, async () => viewer.name),
    new PersonaConversationsService(appMongo, viewer, now),
  );
  const nicknames = new NicknamesService(
    appMongo,
    viewer,
    async () => viewer.name,
  );
  const messages = new MessagesService(appMongo, viewer, now);
  const attachments = new AttachmentsService(
    appMongo,
    { ...memoryBucket().bucket, ...options.media },
    viewer,
    options.warn ?? (() => {}),
    options.transcriber ?? (async () => ({ text: "", durationSeconds: 0 })),
  );
  const runMessages = new RunMessagesService(
    appMongo,
    viewer,
    now,
    attachments,
  );
  const runtime = options.runtime ?? kit.runtime;
  const idle = new IdleService(runtime, runMessages);
  const conversations = new ConversationsService(
    appMongo,
    models,
    personas,
    projects,
    viewer,
    now,
    idle,
    teamDefaults.restoreWindowMs,
  );
  return {
    models,
    personas,
    nicknames,
    projects,
    mcpServers,
    attachments,
    now,
    messages,
    runMessages,
    runtime,
    idle,
    conversations,
  };
}

// The services of a member, wired as the registry wires them, over `options`'s
// ports.
function servicesOfMember(
  kit: Kit,
  options: MemberOptions,
  viewer: SessionViewer,
  // Where an 80 % budget alert goes besides the mail (the push, slice 14).
  onAlert: AlertHook,
) {
  const core = coreOf(kit, options, viewer);
  const { conversations, messages, idle, now } = core;
  const adapters = options.adapters ?? kit.adapters;
  const warn = options.warn ?? (() => {});
  const titles = new TitlesService(
    appMongo,
    core.models,
    adapters,
    options.titleModelId ?? "claude-haiku-5-5",
    warn,
    now,
  );
  // The budgets, over the real spend, as the registry wires them: a member
  // with the default budget (20 USD) and the kit's memory mailer.
  const members = new MembersService(appMongo, kit.auth, viewer, specProfiles);
  const memory = new MemoryService(appMongo, core.personas, members, viewer);
  const actions = new ActionsService(
    appMongo,
    conversations,
    combinedActionTools([
      memoryActionTools(memory, core.personas),
      mcpActionTools(core.mcpServers, core.personas),
    ]),
    viewer,
    now,
  );
  const budgets = new BudgetsService(
    {
      mongo: appMongo,
      spend: new SpendService(appMongo),
      members,
      mail: { mailer: kit.auth.mailer, from: kit.auth.from },
      background: kit.auth.background,
      onAlert,
      now,
    },
    viewer,
  );
  const artifactRuns = new ArtifactsRunsService(appMongo, viewer, now);
  const relationship = new RelationshipService(
    appMongo,
    conversations,
    messages,
    idle,
    adapters,
    warn,
    viewer,
    now,
  );
  const deps = {
    conversations,
    budgets,
    relationship,
    messages,
    runMessages: core.runMessages,
    titles,
    skillUse: new SkillUseService(
      appMongo,
      new SkillsService(appMongo, viewer),
      core.models,
      adapters,
      options.titleModelId ?? "claude-haiku-5-5",
      warn,
      now,
    ),
    actions,
    models: core.models,
    personas: core.personas,
    nicknames: core.nicknames,
    attachments: core.attachments,
    memory,
    artifacts: artifactRuns,
    mcp: core.mcpServers,
    projects: new ProjectSearchService(
      {
        mongo: appMongo,
        embedder: kit.projects.embedder,
        vectors: kit.projects.vectors,
      },
      core.projects,
      viewer,
    ),
    adapters,
    webSearch: options.webSearch ?? noWebSearch,
    runtime: core.runtime,
    idle,
    observers: options.observers ?? [],
    background: kit.auth.background,
    sends: options.sends ?? unthrottled.sends,
    play: options.play ?? false,
    warn,
    now,
  };
  return {
    teamDefaults: new TeamDefaults(appMongo),
    adminSettings: new AdminSettingsService(
      appMongo,
      budgets,
      core.models,
      viewer,
    ),
    audit: new AuditService(
      appMongo,
      { namesOf: (ids) => members.namesOf(ids) },
      viewer,
    ),
    personas: core.personas,
    projects: core.projects,
    projectSearch: deps.projects,
    documents: new DocumentsService(
      appMongo,
      core.projects,
      { ...memoryBucket().bucket, ...options.media },
      kit.projects.vectors,
      kit.projects.queue,
      viewer,
      warn,
    ),
    attachments: core.attachments,
    mcpServers: core.mcpServers,
    members,
    memory,
    skills: new SkillsService(appMongo, viewer),
    templates: new MessageTemplatesService(appMongo, viewer),
    artifacts: new ArtifactsService(appMongo, conversations, viewer),
    artifactRuns,
    actions,
    budgets,
    conversations,
    messages,
    runMessages: core.runMessages,
    titles,
    runtime: core.runtime,
    deps,
    relationship,
    runs: new RunsService(deps, viewer),
    search: new SearchService(appMongo, conversations, viewer, SEARCH_CAP),
    marks: new MarksService(appMongo, conversations, viewer, now),
    branches: new BranchesService(
      appMongo,
      conversations,
      messages,
      viewer,
      now,
      idle,
    ),
    reactions: new ReactionsService(
      appMongo,
      conversations,
      messages,
      viewer,
      now,
    ),
    deletion: new MessageDeletionService(
      appMongo,
      conversations,
      messages,
      idle,
      viewer,
      now,
      new TeamDefaults(appMongo).restoreWindowMs,
    ),
    companion: new CompanionService(
      appMongo,
      conversations,
      core.personas,
      core.models,
      memory,
      (options.erasure ?? ((real) => real))(
        new ConversationEraser(
          appMongo,
          { ...memoryBucket().bucket, ...options.media },
          new AttachmentsPurge(
            appMongo,
            { ...memoryBucket().bucket, ...options.media },
            warn,
          ),
          new ArtifactsPurge(appMongo),
        ),
      ),
      idle,
      options.resets ?? unthrottled.resets,
      viewer,
      now,
    ),
    exports: new ExportsService(
      appMongo,
      conversations,
      messages,
      options.media ?? memoryBucket().bucket,
      options.exports ?? unthrottled.exports,
      viewer,
      warn,
      now,
    ),
  };
}

// A member's conversation services for specs, over a real account, whose
// budget alerts go to no push (`noPush`).
export function memberOf(kit: Kit, options: MemberOptions = {}) {
  return memberAlertedTo(kit, noPush, options);
}

// The same, with the hook budget alerts are announced to (the push's place).
export async function memberAlertedTo(
  kit: Kit,
  onAlert: AlertHook,
  options: MemberOptions = {},
) {
  const account = await signedInAccount(kit, options);
  const viewer = await sessionViewer(kit, account.token);
  return {
    id: account.userId,
    token: account.token,
    viewer,
    ...servicesOfMember(kit, options, viewer, onAlert),
  };
}

const haiku = "claude-haiku-5-5";
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

// Adapters that answer the next `texts` in turn, and title with "Zebra notes".
export const scripted = (...texts: string[]) =>
  adaptersByModel({
    [sonnet]: fakeModel(texts.map((text) => ({ text, usage }))),
    [haiku]: fakeModel(texts.map(() => ({ object: { title: "Zebra notes" } }))),
  });

type Member = Awaited<ReturnType<typeof memberOf>>;

// A conversation of `ada` with a new persona, empty; returns its id.
export async function startedBy(ada: Member) {
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  const conversation = await ada.conversations.start({
    personaId: String(sage._id),
  });
  return String(conversation._id);
}

// Sends `text` and waits for the answer (and the title) to be written.
export async function ask(
  kit: Pick<ReturnType<typeof authApp>, "auth">,
  ada: Member,
  conversationId: string,
  text: string,
) {
  const sent = await ada.runs.send({ conversationId, text });
  await ada.runtime.settled(sent.runId);
  await kit.auth.background.settled();
  return sent;
}
