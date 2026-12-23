import type { ClavixWebhooks } from "@softistx/alxia-clavix/webhooks";
import type { MediaBucket } from "@softistx/alxia-media";
import type { Notify } from "@softistx/notify";
import type { RelayPublicKey } from "@softistx/wavix-server";
import type { SuperAdmins } from "../auth/access";
import type { Auth } from "../auth/auth";
import type { AccountPictures } from "../config/clavix-picture";
import type { ClavixProfiles } from "../config/clavix-profiles";
import type { ClavixUsers } from "../config/clavix-users";
import type { BrainCredential } from "../config/voice-brain";
import type { BaseOptions } from "../http/context";
import type { Throttle } from "../limits/throttle";
import type { CallSummaryQueue } from "../modules/calls";
import type { AssistantAgent } from "../modules/calls/calls.assistant.agent";
import type {
  ModelAdapters,
  RunOptions,
  WebSearchTools,
} from "../modules/conversations";
import type {
  CallLiveEvents,
  LiveAccess,
  RelayAdmin,
} from "../modules/integration";
import type { MachineTokens } from "../modules/integration/integration.machine";
import type { WebhookQueue } from "../modules/integration/integration.webhook.publisher";
import type { McpConnector } from "../modules/mcp-servers";
import type { StatusStore } from "../modules/models";
import type { NoticeType } from "../modules/notifications";
import type {
  IndexQueue,
  ProjectEmbedder,
  VectorIndex,
} from "../modules/projects";
import type { DirectEvents } from "../modules/social";
import type { VoicePorts, WavixPorts } from "../modules/voice";

// What `createApp` takes: the base's and the runs' options, and the ports a
// spec gives its own.
export type AppOptions = BaseOptions &
  RunOptions & {
    auth?: Auth;
    // The Clavix subjects that are super admins: `SUPER_ADMIN_SUBS` by default.
    superAdmins?: SuperAdmins;
    throttle?: Throttle;
    statuses?: StatusStore;
    // The provider adapters conversations call: `serverModels` by default.
    adapters?: ModelAdapters;
    // The web search an Ollama model is given: `SEARXNG_URL`'s by default.
    webSearch?: WebSearchTools;
    now?: () => Date; // the one clock of the services
    // The cheap model that titles conversations: `TITLE_MODEL_ID` by default.
    titleModelId?: string;
    media?: MediaBucket; // the private bucket: `S3_*`'s by default
    // The projects' ports: `EMBED_BASE_URL`'s embeddings, the vector index, the queue.
    embedder?: ProjectEmbedder;
    vectors?: VectorIndex;
    indexQueue?: IndexQueue;
    // Where the signed webhooks to the consumer apps wait for delivery: the
    // `integrationWebhooks` queue by default.
    webhookQueue?: WebhookQueue;
    // Where an ended, transcribed call waits for its summary: the
    // `callSummaries` queue by default.
    callSummaries?: CallSummaryQueue;
    // The MCP servers' connector: `serverMcp` by default.
    mcp?: McpConnector;
    // The voice servers: `WHISPER_URL`'s and `PIPER_URL`'s by default.
    voice?: VoicePorts;
    // The live voice agent (Wavix): `WAVIX_*`'s by default, unavailable when unset.
    wavix?: WavixPorts;
    // What the agent presents to its brain route: `WAVIX_AGENT_SECRET_FILE`'s
    // secret by default (none: the route answers 503).
    brainCredential?: BrainCredential;
    // What Clavix says of a user: its machine client by default.
    clavixUsers?: ClavixUsers;
    // The Clavix machine tokens the integration API accepts: the
    // `CLAVIX_INTEGRATION_AUDIENCE` resource's by default, none when unset.
    machineTokens?: MachineTokens | null;
    // Members' names and photos, read live from Clavix: over `clavixUsers`
    // with a five-minute cache by default.
    clavixProfiles?: ClavixProfiles;
    // Serves the account pictures: the shared Clavix handler by default.
    accountPictures?: AccountPictures;
    // The direct messages' live events: `serverDirectEvents` by default.
    directEvents?: DirectEvents;
    // The integration calls' live events, the live tokens and the relay's
    // session closing: the server's by default (`src/config/redis.ts`,
    // `src/config/call-live.ts`).
    callLiveEvents?: CallLiveEvents;
    liveAccess?: LiveAccess;
    relayAdmin?: RelayAdmin;
    assistantAgent?: AssistantAgent;
    // The relay's events public key(s): its signed session events
    // (`POST /integration/relay/events`) are refused without one.
    relayEventKeys?: readonly RelayPublicKey[];
    classMaxParticipants?: number;
    // The notices' delivery: `serverNotify` by default.
    notify?: Notify<NoticeType>;
    // Clavix's signed events (a member's name or picture changed): the route
    // exists when `CLAVIX_WEBHOOK_SECRET_FILE` is set; a spec gives its own.
    clavixWebhooks?: ClavixWebhooks;
    catalogues?: () => boolean;
  };
