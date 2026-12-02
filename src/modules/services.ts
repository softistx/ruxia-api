import type { AgentObserver } from "@softistx/ai-core";
import type { MediaBucket } from "@softistx/alxia-media";
import DataLoader from "dataloader";
import type { Auth } from "../auth/auth";
import type { Viewer } from "../auth/viewer";
import { type AppMongo, appMongo } from "../config/db";
import { mcpHeaderSealer, mcpHostPolicy } from "../config/mcp";
import { i18n } from "../i18n";
import type { Throttle } from "../limits/throttle";
import {
  PasskeysService,
  SecondFactorService,
  SignInService,
  StepUpService,
} from "./accounts";
import { AdminSettingsService, AuditService, TeamDefaults } from "./admin";
import {
  ArtifactsPurge,
  ArtifactsRunsService,
  ArtifactsService,
} from "./artifacts";
import { AttachmentsPurge, AttachmentsService } from "./attachments";
import { BudgetsService, noPush } from "./budgets";
import {
  ConversationEraser,
  type ConversationsRuntime,
  combinedActionTools,
  conversationsServices,
  type ModelAdapters,
  SpendService,
  type WebSearchTools,
} from "./conversations";
import { InvitationsService } from "./invitations";
import {
  type McpConnector,
  McpServersService,
  mcpActionTools,
} from "./mcp-servers";
import { MembersService, memberRenamer } from "./members";
import { MemoryService, memoryActionTools } from "./memory";
import { ModelsService, oncePerMinute, type StatusStore } from "./models";
import {
  type AvatarMaturity,
  AvatarsService,
  NicknamesService,
  PersonasService,
} from "./personas";
import {
  DocumentsService,
  type IndexQueue,
  type ProjectEmbedder,
  ProjectSearchService,
  ProjectsService,
  type VectorIndex,
} from "./projects";
import { loadedCatalogues, TranslationsService } from "./translations";
import { clipsOf, type VoicePorts, voiceServices } from "./voice";

// One logger for every request: a down status store is said once a minute.
const statusWarning = oncePerMinute(
  (message) => console.warn(message),
  () => Date.now(),
);

// What a request is built from.
export type ServiceDeps = {
  auth: Auth;
  request: Request;
  viewer: Viewer | null;
  throttle: Throttle;
  clientIp: string | undefined;
  statuses: StatusStore;
  adapters: ModelAdapters;
  webSearch: WebSearchTools;
  titleModelId: string;
  // Where the runs live (one per app) and what watches each of them.
  runtime: ConversationsRuntime;
  observers: readonly AgentObserver[];
  // The private bucket (the exports, the attachments and the documents).
  media: MediaBucket;
  // The projects' ports: the embeddings, the vector index and the indexing queue.
  embedder: ProjectEmbedder;
  vectors: VectorIndex;
  indexQueue: IndexQueue;
  // The network side of the MCP servers (connects and lists their tools).
  mcp: McpConnector;
  // The voice servers (Whisper and Piper).
  voice: VoicePorts;
  now: () => Date;
};

// What a request builds anew, so none is shared between requests: the
// services over janus, with the request's own limit (bound to its client
// address). Modules join with their slices.
// What the media routes ask about maturity, with no request viewer: the
// team's switch, and a given member's confirmation.
export function avatarMaturity(mongo: Pick<AppMongo, "db">): AvatarMaturity {
  const team = new TeamDefaults(mongo);
  return {
    allowed: () => team.allowMaturePersonas(),
    confirmedBy: async (viewerId) =>
      (await mongo.db.members.findById(viewerId))?.adultConfirmedAt instanceof
      Date,
  };
}

export function services(deps: ServiceDeps) {
  const limit = deps.throttle.client(deps.clientIp);
  const members = new MembersService(appMongo, deps.auth, deps.viewer);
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
  const nicknames = new NicknamesService(appMongo, deps.viewer);
  const personas = new PersonasService(
    appMongo,
    modelCatalogue,
    new AvatarsService(appMongo, avatarMaturity(appMongo)),
    projects,
    mcpServers,
    deps.viewer,
    (id) => owners.load(id),
    () => teamDefaults.defaultModelId(),
    {
      allowed: () => teamDefaults.allowMaturePersonas(),
      confirmed: () => members.adultConfirmed(),
    },
    nicknames,
  );
  // The month's spend is conversations' aggregate; the budgets read it through
  // their port and the runs ask the budgets back (the send stop, the alert).
  const budgets = new BudgetsService(
    {
      mongo: appMongo,
      spend: new SpendService(appMongo),
      members,
      mail: { mailer: deps.auth.mailer, from: deps.auth.from },
      background: deps.auth.background,
      // Web Push (slice 14) replaces this no-op.
      onAlert: noPush,
      now: deps.now,
    },
    deps.viewer,
  );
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
  );
  // The artifacts' reads need the member's conversations, which the chat side
  // built with the artifacts' run service: two services, one collection.
  const artifacts = new ArtifactsService(
    appMongo,
    chat.conversations,
    deps.viewer,
  );
  const { voice, speech } = voiceServices({
    clips: clipsOf(
      deps.media,
      (message) => statusWarning("voice", message),
      deps.now,
    ),
    voice: deps.voice,
    throttle: deps.throttle,
    messages: chat.messages,
    conversations: chat.conversations,
    viewer: deps.viewer,
    signal: deps.request.signal,
  });
  return {
    signIn: new SignInService(deps.auth, deps.request, limit),
    passkeys: new PasskeysService(deps.auth, deps.request, deps.viewer, limit),
    stepUp: new StepUpService(deps.auth, deps.request, deps.viewer),
    secondFactor: new SecondFactorService(
      deps.auth,
      deps.request,
      deps.viewer,
      limit,
    ),
    members,
    teamDefaults,
    adminSettings: new AdminSettingsService(
      appMongo,
      budgets,
      modelCatalogue,
      deps.viewer,
    ),
    audit: new AuditService(
      appMongo,
      { namesOf: (ids) => members.namesOf(ids) },
      deps.viewer,
    ),
    invitations: new InvitationsService(
      appMongo,
      deps.auth,
      deps.viewer,
      limit,
      () => new Date(),
      memberRenamer(appMongo),
    ),
    models: modelCatalogue,
    budgets,
    personas,
    nicknames,
    memory,
    artifacts,
    voice,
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

// The projects and their documents, for a request.
function projectsSide(deps: ServiceDeps) {
  const teamDefaults = new TeamDefaults(appMongo);
  const projects = new ProjectsService(
    appMongo,
    deps.viewer,
    deps.now,
    teamDefaults.restoreWindowMs,
  );
  const documents = new DocumentsService(
    appMongo,
    projects,
    deps.media,
    deps.vectors,
    deps.indexQueue,
    deps.viewer,
    (message) => statusWarning("documents", message),
  );
  return { projects, documents };
}

// What a project shows of its documents and personas, one read for a list of
// projects.
function projectLoaders(
  documents: DocumentsService,
  personas: PersonasService,
) {
  return {
    documents: new DataLoader((ids: readonly string[]) =>
      documents.ofProjects(ids),
    ),
    personaIds: new DataLoader((ids: readonly string[]) =>
      personas.boundToAll(ids),
    ),
  };
}

// The attachments and the conversations, which share them: the runs read the
// files and link them to the messages they write.
function chatSide(
  deps: ServiceDeps,
  models: ModelsService,
  budgets: BudgetsService,
  personas: PersonasService,
  nicknames: NicknamesService,
  memory: MemoryService,
  mcpServers: McpServersService,
  projects: ProjectsService,
) {
  const attachments = new AttachmentsService(
    appMongo,
    deps.media,
    deps.viewer,
    (message) => statusWarning("attachments", message),
  );
  const chat = conversationsServices({
    mongo: appMongo,
    viewer: deps.viewer,
    models,
    budgets,
    personas,
    nicknames,
    attachments,
    memory,
    artifacts: new ArtifactsRunsService(appMongo, deps.viewer, deps.now),
    projects: new ProjectSearchService(
      { mongo: appMongo, embedder: deps.embedder, vectors: deps.vectors },
      projects,
      deps.viewer,
    ),
    projectLookup: projects,
    mcp: mcpServers,
    actionTools: combinedActionTools([
      memoryActionTools(memory, personas),
      mcpActionTools(mcpServers, personas),
    ]),
    adapters: deps.adapters,
    webSearch: deps.webSearch,
    titleModelId: deps.titleModelId,
    restoreWindowMs: new TeamDefaults(appMongo).restoreWindowMs,
    runtime: deps.runtime,
    observers: deps.observers,
    background: deps.auth.background,
    sends: deps.throttle.sends,
    media: deps.media,
    exports: deps.throttle.exports,
    resets: deps.throttle.resets,
    erasure: new ConversationEraser(
      appMongo,
      deps.media,
      new AttachmentsPurge(appMongo, deps.media, (message) =>
        statusWarning("attachments", message),
      ),
      new ArtifactsPurge(appMongo),
    ),
    warn: statusWarning,
    now: deps.now,
  });
  return { attachments, ...chat };
}

export type Services = ReturnType<typeof services>;
