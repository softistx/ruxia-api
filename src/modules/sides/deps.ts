import type { AgentObserver } from "@softistx/ai-core";
import type { MediaBucket } from "@softistx/alxia-media";
import type { Notify } from "@softistx/notify";
import type { SuperAdmins } from "../../auth/access";
import type { Auth } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { ClavixProfiles } from "../../config/clavix-profiles";
import type { ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import { TeamDefaults } from "../admin";
import type { AssistantAgent } from "../calls/calls.assistant.agent";
import type { CallSummaryQueue } from "../calls/calls.summary.worker";
import type {
  ConversationsRuntime,
  ModelAdapters,
  WebSearchTools,
} from "../conversations";
import type { CallLiveEvents, LiveAccess, RelayAdmin } from "../integration";
import type { WebhookEvents } from "../integration/integration.webhook.publisher";
import type { McpConnector } from "../mcp-servers";
import { oncePerMinute, type StatusStore } from "../models";
import type { NoticeType } from "../notifications";
import type { AvatarMaturity } from "../personas";
import type { IndexQueue, ProjectEmbedder, VectorIndex } from "../projects";
import type { DirectEvents } from "../social";
import type { VoicePorts, WavixPorts } from "../voice";

// One logger for every request: a down status store is said once a minute.
export const statusWarning = oncePerMinute(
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
  // The Clavix subjects that are super admins (`SUPER_ADMIN_SUBS`).
  superAdmins: SuperAdmins;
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
  // Where an ended, transcribed call waits for its summary.
  callSummaries: CallSummaryQueue;
  // The live voice agent: its relay, its signing key and its control API.
  wavix: WavixPorts;
  // What the integration services tell once something happened (the signed
  // webhooks to the consumer apps), and whether plain http to a local host is
  // allowed for them.
  webhookEvents: WebhookEvents;
  webhookDev: boolean;
  // What Clavix says of a user (its address, proved or not, and its name).
  clavixUsers: ClavixUsers;
  // Members' names and photos, read live from Clavix (five minutes at most).
  clavixProfiles: ClavixProfiles;
  // The direct messages' live events (Redis, or this process).
  directEvents: DirectEvents;
  // The integration calls' live events, the token and address of their
  // stream, and what ends a participant's relay sessions.
  callLiveEvents: CallLiveEvents;
  liveAccess: LiveAccess;
  relayAdmin: RelayAdmin;
  assistantAgent: AssistantAgent;
  // Whether the relay's session events are accepted (an events key is set).
  relayEvents: boolean;
  classMaxParticipants: number;
  // The notices' delivery (store, queues, Web Push) and the issuer their
  // recipients are keyed under.
  notify: Notify<NoticeType>;
  noticeIss: string;
  now: () => Date;
};

// What the media routes ask about maturity, with no request viewer: the
// team's switch, and a given member's confirmation.
export function avatarMaturity(
  mongo: Pick<AppMongo, "db">,
  isSuperAdmin: (viewerId: string) => boolean,
): AvatarMaturity {
  const team = new TeamDefaults(mongo);
  return {
    allowed: () => team.allowMaturePersonas(),
    companionsOpen: isSuperAdmin,
    confirmedBy: async (viewerId) =>
      (await mongo.db.members.findById(viewerId))?.adultConfirmedAt instanceof
      Date,
  };
}
