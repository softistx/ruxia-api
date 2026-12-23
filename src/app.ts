import { health } from "@softistx/alxia";
import {
  type ClavixWebhooks,
  clavixWebhookRoute,
} from "@softistx/alxia-clavix/webhooks";
import { graphql, type ServerContext } from "@softistx/alxia-graphql";
import type { MediaBucket } from "@softistx/alxia-media";
import {
  janusGraxia,
  janusGraxiaMaskError,
} from "@softistx/janus-graphql/graxia";
import type { Notify } from "@softistx/notify";
import type { RelayPublicKey } from "@softistx/wavix-server";
import { type SuperAdmins, superAdminsOf } from "./auth/access";
import type { Auth } from "./auth/auth";
import type { Viewer } from "./auth/viewer";
import { serverAuth } from "./config/auth";
import {
  serverLiveAccess,
  serverRelayAdmin,
  serverRelayEventKeys,
} from "./config/call-live";
import { serverCallSummaryQueue } from "./config/call-summaries";
import { withClavix } from "./config/clavix";
import {
  type AccountPictures,
  serverAccountPictures,
} from "./config/clavix-picture";
import {
  type ClavixProfiles,
  serverClavixProfiles,
} from "./config/clavix-profiles";
import { type ClavixUsers, serverClavixUsers } from "./config/clavix-users";
import { serverClavixWebhooks } from "./config/clavix-webhooks";
import { appMongo, closeDatabases } from "./config/db";
import { serverEmbedder } from "./config/embeddings";
import { env } from "./config/env";
import { serverMachineTokens } from "./config/machine-tokens";
import { serverMcp } from "./config/mcp";
import { serverMedia } from "./config/media";
import { serverModels } from "./config/models";
import { issuer, serverNotify } from "./config/notify";
import {
  redis,
  serverCallLiveEvents,
  serverDirectEvents,
  serverStatuses,
  serverThrottle,
} from "./config/redis";
import { transcriptSealer } from "./config/transcripts";
import { serverIndexQueue, serverVectors } from "./config/vectors";
import { serverVoice } from "./config/voice";
import {
  type BrainCredential,
  serverBrainCredential,
} from "./config/voice-brain";
import { serverWavix } from "./config/wavix";
import { serverWebSearch } from "./config/web-search";
import { serverWebhookDev, serverWebhookQueue } from "./config/webhooks";
import { type Base, type BaseOptions, createBase } from "./http/context";
import { clientHeader } from "./http/csrf";
import { graphqlPlugins } from "./http/graphql-plugins";
import { schema } from "./http/schema";
import type { Throttle } from "./limits/throttle";
import { AttachmentFiles } from "./modules/attachments";
import {
  type CallSummaryQueue,
  CallTranscriptsService,
  CaptionTranslator,
  transcriptsRoute,
} from "./modules/calls";
import {
  type AssistantAgent,
  wavixAssistant,
} from "./modules/calls/calls.assistant.agent";
import {
  conversationOwnerOf,
  ExportFiles,
  type ModelAdapters,
  type RunOptions,
  runEvents,
  runTransport,
  type WebSearchTools,
} from "./modules/conversations";
import type {
  CallLiveEvents,
  LiveAccess,
  RelayAdmin,
} from "./modules/integration";
import { integrationCallLiveRoute } from "./modules/integration/integration.calls.live.route";
import { IntegrationCallsLive } from "./modules/integration/integration.calls.live.service";
import { integrationRelayEventsRoute } from "./modules/integration/integration.calls.presence.route";
import { IntegrationCallsPresence } from "./modules/integration/integration.calls.presence.service";
import {
  type MachineTokens,
  verifyMachine,
} from "./modules/integration/integration.machine";
import { IntegrationService } from "./modules/integration/integration.service";
import {
  WebhookPublisher,
  type WebhookQueue,
} from "./modules/integration/integration.webhook.publisher";
import { createProvisioner } from "./modules/invitations/invitations.provision";
import type { McpConnector } from "./modules/mcp-servers";
import { appMedia } from "./modules/media";
import { memberJoiner } from "./modules/members/members.joiner";
import type { StatusStore } from "./modules/models";
import type { NoticeType } from "./modules/notifications";
import { AvatarsService } from "./modules/personas";
import {
  DocumentFiles,
  type IndexQueue,
  type ProjectEmbedder,
  type VectorIndex,
} from "./modules/projects";
import { avatarMaturity, type Services, services } from "./modules/services";
import { roomBrain } from "./modules/sides/assistant-brain.side";
import {
  accountPictureRoute,
  type DirectEvents,
  directEventsRoute,
  PictureAccess,
  PRESENCE_TOUCH_MS,
} from "./modules/social";
import { AiSettingsService } from "./modules/social/services/ai-settings.service";
import { cataloguesLoaded } from "./modules/translations";
import {
  BrainService,
  brainRoute,
  brainSessionsOf,
  brainViewer,
  clipsOf,
  speechRoute,
  type VoicePorts,
  type WavixPorts,
} from "./modules/voice";

// The largest body /graphql reads.
export const BODY_LIMIT = 100 * 1024;

// POST and GET /graphql over the schema: the context carries the request's
// services. The IDE (Apollo Sandbox) is given the client header.
function graphqlRoute(
  app: Base,
  auth: Auth,
  servicesOf: (
    viewer: Viewer | null,
    request: Request,
    ip: string | undefined,
  ) => Services,
) {
  return graphql(app, {
    schema,
    context: ({
      request,
      serverContext: { viewer, ip },
    }: {
      request: Request;
      serverContext: ServerContext<Base["~context"]>;
    }) => ({ services: servicesOf(viewer, request, ip) }),
    plugins: [
      ...graphqlPlugins,
      janusGraxia({ auth: auth.accounts, clock: auth.clock }),
    ],
    maskError: janusGraxiaMaskError(),
    // The app's own depth, cost and breadth limits (src/http/query-limits.ts).
    limits: {
      depth: false,
      aliases: false,
      rootFields: false,
      directives: false,
      cost: false,
    },
    ide: "apollo-sandbox",
    sandbox: { initialHeaders: { [clientHeader]: "apollo-sandbox" } },
  });
}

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

// The probes (GET /health, GET /ready), then POST and GET /graphql behind the
// base's middlewares. The IDE (Apollo Sandbox, on a browser's GET) follows
// alxia's dev switch: on under `bun dev` (NODE_ENV=development), off
// otherwise. /graphql refuses a request without `x-ruxia-client`
// (src/http/csrf.ts), which Apollo Sandbox is given. /ready answers 503 while
// MongoDB does not (src/config/db.ts), and until the error catalogue is loaded
// (src/modules/translations); a spec gives its own `catalogues`.
//
// Who sends a request is the account of its Clavix access token (`withClavix`,
// src/config/clavix.ts; docs/clavix.md), and the anonymous operations count the
// client's address in `throttle` (`serverThrottle`, src/config/redis.ts); a spec
// gives its own `auth` (a memory mailer, a fixed clock) and `throttle`.
export function createApp(options: AppOptions = {}) {
  const auth = options.auth ?? serverAuth();
  const throttle = options.throttle ?? serverThrottle;
  const superAdmins =
    options.superAdmins ?? superAdminsOf(env.SUPER_ADMIN_SUBS);
  const statuses = options.statuses ?? serverStatuses;
  const media = options.media ?? serverMedia;
  const embedder = options.embedder ?? serverEmbedder;
  const vectors = options.vectors ?? serverVectors;
  const indexQueue = options.indexQueue ?? serverIndexQueue;
  const webhookEvents = new WebhookPublisher({
    mongo: appMongo,
    queue: options.webhookQueue ?? serverWebhookQueue,
    now: options.now ?? (() => new Date()),
    log: (message) => console.warn(message),
  });
  const callSummaries = options.callSummaries ?? serverCallSummaryQueue;
  const mcp = options.mcp ?? serverMcp;
  const voice = options.voice ?? serverVoice;
  const wavix = options.wavix ?? serverWavix;
  const adapters = options.adapters ?? serverModels;
  const webSearch = options.webSearch ?? serverWebSearch;
  const now = options.now ?? (() => new Date());
  const titleModelId = options.titleModelId ?? env.TITLE_MODEL_ID;
  const { runtime, observers, heartbeatMs } = runTransport(options);
  const cataloguesReady = options.catalogues ?? cataloguesLoaded;
  const clavixUsers = options.clavixUsers ?? serverClavixUsers();
  const clavixProfiles =
    options.clavixProfiles ?? serverClavixProfiles(clavixUsers);
  const directEvents = options.directEvents ?? serverDirectEvents;
  const callLiveEvents = options.callLiveEvents ?? serverCallLiveEvents;
  const liveAccess = options.liveAccess ?? serverLiveAccess;
  const relayAdmin = options.relayAdmin ?? serverRelayAdmin;
  const assistantAgent = options.assistantAgent ?? wavixAssistant(wavix);
  const relayEventKeys = options.relayEventKeys ?? serverRelayEventKeys;
  const classMaxParticipants =
    options.classMaxParticipants ?? env.INTEGRATION_CLASS_MAX_PARTICIPANTS;
  // A member's Clavix picture, served from the API's origin (`GET
  // /media/accounts/:accountId/picture`), to the members who may see it.
  const pictureAccess = new PictureAccess(appMongo);
  const accountPictures =
    options.accountPictures ??
    serverAccountPictures(clavixProfiles, (viewer, accountId) =>
      pictureAccess.mayView(viewer, accountId),
    );
  const servicesOf = servicesFactory({
    auth,
    throttle,
    statuses,
    adapters,
    webSearch,
    titleModelId,
    runtime,
    observers,
    media,
    embedder,
    vectors,
    indexQueue,
    callSummaries,
    mcp,
    voice,
    wavix,
    webhookEvents,
    webhookDev: serverWebhookDev,
    clavixUsers,
    clavixProfiles,
    directEvents,
    callLiveEvents,
    liveAccess,
    relayAdmin,
    assistantAgent,
    relayEvents: relayEventKeys.length > 0,
    classMaxParticipants,
    notify: options.notify ?? serverNotify,
    noticeIss: issuer,
    superAdmins,
    now,
  });
  // The services of a member the voice brain acts for.
  const brainServices = (memberId: string) =>
    servicesOf(
      brainViewer(memberId, superAdmins(memberId)),
      new Request("https://brain.invalid"),
      undefined,
    );
  const webhooks =
    options.clavixWebhooks ??
    serverClavixWebhooks({
      profiles: clavixProfiles,
      isMember: async (sub) =>
        (await appMongo.db.members.count({
          _id: sub,
          movedTo: { $exists: false },
        })) > 0,
    });
  // Access is the Clavix tenant's: its users get an account and a member on
  // their first request (src/modules/invitations/invitations.provision.ts).
  const provision = createProvisioner({
    mongo: appMongo,
    auth,
    clavixUsers,
    joined: memberJoiner(appMongo),
    warn: (message) => console.warn(message),
    now,
  });
  // A service key's request: its app, within the key's own limit.
  const integrations = new IntegrationService({
    mongo: appMongo,
    limit: throttle.integrations,
    now,
  });
  const machineTokens =
    options.machineTokens === undefined
      ? serverMachineTokens()
      : options.machineTokens;
  const built = createBase({
    ...withClavix(options, auth, provision, superAdmins),
    integrations:
      options.integrations ?? ((bearer) => integrations.authenticate(bearer)),
    ...(machineTokens && {
      machine: {
        audience: machineTokens.audience,
        authenticate: async (token: string) =>
          integrations.authenticateMachine(
            await verifyMachine(machineTokens, token),
          ),
      },
    }),
  })
    .plugin(probes(cataloguesReady))
    // Clavix's signed profile events: its own signature, no access token.
    .plugin(clavixWebhookRoute(webhooks))
    // The answers being written, beside /graphql: the same viewer and client
    // header, the events of a run a client follows and resumes.
    .plugin(runEvents(runtime, heartbeatMs))
    // The live events of the direct messages (typing, presence, new
    // messages), one stream per member, beside /graphql.
    .plugin(
      directEventsRoute((viewer, request, ip) => {
        const social = servicesOf(viewer, request, ip);
        return { presence: social.presence, events: social.directEvents };
      }, PRESENCE_TOUCH_MS),
    )
    // The live events of an integration call, one stream per participant, read
    // with the call's live token.
    .plugin(
      integrationCallLiveRoute(
        new IntegrationCallsLive({
          mongo: appMongo,
          events: callLiveEvents,
          access: liveAccess,
        }),
      ),
    )
    // The relay's signed session events (joined, left), stored as the call's
    // attendance and told to the consumer app.
    .plugin(
      integrationRelayEventsRoute(
        new IntegrationCallsPresence({
          mongo: appMongo,
          events: webhookEvents,
          live: callLiveEvents,
          warn: (message) => console.warn(message),
        }),
        relayEventKeys,
        (message) => console.warn(message),
      ),
    )
    // The members' Clavix pictures, beside /media: its own path, read live.
    .plugin(accountPictureRoute(accountPictures))
    // The audio of a message read aloud, beside /graphql too.
    .plugin(
      speechRoute(
        (viewer, request, ip) => servicesOf(viewer, request, ip).speech,
      ),
    )
    // The files, beside /graphql (the persona avatars and the exports of
    // conversations): the viewer is resolved above, the kinds' callbacks
    // read it. Mounted before the body limit, which is /graphql's.
    .plugin(filesOf(throttle, media, indexQueue, now, superAdmins))
    // A body past 100 KiB is refused (413) before it is read, for /graphql
    // below: a query is a few kilobytes (alxia's production guide, "Cap the body").
    .bodyLimit(BODY_LIMIT)
    // The voice agent's brain, beside /graphql: its own bearer secret.
    .plugin(
      brainRoute(
        options.brainCredential ?? serverBrainCredential,
        roomBrain(
          new BrainService({
            owners: conversationOwnerOf(appMongo),
            sessions: brainSessionsOf(appMongo, now),
            runsOf: (ownerId) => brainServices(ownerId).runs,
            runtime,
            heartbeatMs,
            warn: (message) => console.warn(message),
          }),
          {
            servicesOf: brainServices,
            adapters,
            now,
            warn: (message) => console.warn(message),
          },
        ),
      ),
    )
    // The transcribing agent's sentences, behind the same secret.
    .plugin(
      transcriptsRoute(
        options.brainCredential ?? serverBrainCredential,
        new CallTranscriptsService({
          mongo: appMongo,
          events: directEvents,
          seal: transcriptSealer.seal,
          now,
          warn: (message) => console.warn(message),
          // The call's assistant, named aloud, answers in writing.
          onLine: (line) =>
            auth.background.run("call assistant caption", async () => {
              await servicesOf(
                brainViewer(line.speakerId, superAdmins(line.speakerId)),
                new Request("https://transcripts.invalid"),
                undefined,
              ).callAssistantCaptions.heard(line);
            }),
          // Translations run after the answer, paid by a reader.
          translator: new CaptionTranslator({
            mongo: appMongo,
            events: directEvents,
            seal: transcriptSealer.seal,
            runner: {
              run: (input) =>
                servicesOf(
                  brainViewer(
                    input.requesterId,
                    superAdmins(input.requesterId),
                  ),
                  new Request("https://transcripts.invalid"),
                  undefined,
                ).aiRunner.run(input),
            },
            optedOut: (ids) =>
              new AiSettingsService(appMongo, null).optedOut(ids),
            background: auth.background,
            now,
          }),
        }),
      ),
    )
    .plugin((app) => graphqlRoute(app, auth, servicesOf))
    .onStop(async () => {
      // The runs end first (FAILED `INTERRUPTED`, written before the
      // database closes); the open streams have ended with the shutdown.
      await runtime.abortAll();
      await closeDatabases();
      await redis?.close();
    });
  // `servicesOf` stays reachable for the background jobs started by
  // src/server.ts, which act as a member (the scheduled messages).
  return Object.assign(built, { servicesOf });
}

// The services of a request: what every request shares, bound to its viewer,
// its request and its client address.
function servicesFactory(
  shared: Omit<
    Parameters<typeof services>[0],
    "request" | "viewer" | "clientIp"
  >,
) {
  return (viewer: Viewer | null, request: Request, ip: string | undefined) =>
    services({ ...shared, request, viewer, clientIp: ip });
}

// The files beside /graphql: the persona avatars, the conversation exports, the
// attachments and the project documents.
function filesOf(
  throttle: Throttle,
  media: MediaBucket,
  indexQueue: IndexQueue,
  now: () => Date,
  superAdmins: SuperAdmins,
) {
  return appMedia(
    {
      avatars: new AvatarsService(
        appMongo,
        avatarMaturity(appMongo, superAdmins),
      ),
      exports: new ExportFiles(appMongo),
      attachments: new AttachmentFiles(appMongo),
      documents: new DocumentFiles(appMongo, indexQueue, (message) =>
        console.warn(message),
      ),
      clips: clipsOf(media, (message) => console.warn(message), now),
      warn: (message) => console.warn(message),
      throttle,
    },
    media,
  );
}

// /health and /ready: Mongo answers a ping within a second, and the error
// catalogue is loaded (`cataloguesLoaded`: 503 until the first load).
function probes(cataloguesReady: () => boolean) {
  return health({
    checks: {
      mongo: async () =>
        Object.values(await appMongo.ping({ timeoutMS: 1_000 })).every(
          (result) => result.ok,
        ),
      catalogues: async () => cataloguesReady(),
    },
  });
}

// The app the server runs.
export const app = createApp();

export type App = typeof app;
