import { superAdminsOf } from "../auth/access";
import { serverAuth } from "../config/auth";
import {
  serverLiveAccess,
  serverRelayAdmin,
  serverRelayEventKeys,
} from "../config/call-live";
import { serverCallSummaryQueue } from "../config/call-summaries";
import { serverAccountPictures } from "../config/clavix-picture";
import { serverClavixProfiles } from "../config/clavix-profiles";
import { serverClavixUsers } from "../config/clavix-users";
import { appMongo } from "../config/db";
import { serverEmbedder } from "../config/embeddings";
import { env } from "../config/env";
import { serverMcp } from "../config/mcp";
import { serverMedia } from "../config/media";
import { serverModels } from "../config/models";
import { serverNotify } from "../config/notify";
import {
  serverCallLiveEvents,
  serverDirectEvents,
  serverStatuses,
  serverThrottle,
} from "../config/redis";
import { serverIndexQueue, serverVectors } from "../config/vectors";
import { serverVoice } from "../config/voice";
import { serverWavix } from "../config/wavix";
import { serverWebSearch } from "../config/web-search";
import { serverWebhookQueue } from "../config/webhooks";
import { wavixAssistant } from "../modules/calls/calls.assistant.agent";
import { runTransport } from "../modules/conversations";
import { WebhookPublisher } from "../modules/integration/integration.webhook.publisher";
import { PictureAccess } from "../modules/social";
import { cataloguesLoaded } from "../modules/translations";
import type { AppOptions } from "./options";

// Every port `createApp` hands on, each the spec's own or the server's.
export function appPorts(options: AppOptions) {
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
  const notify = options.notify ?? serverNotify;
  return {
    notify,
    auth,
    throttle,
    superAdmins,
    statuses,
    media,
    embedder,
    vectors,
    indexQueue,
    webhookEvents,
    callSummaries,
    mcp,
    voice,
    wavix,
    adapters,
    webSearch,
    now,
    titleModelId,
    runtime,
    observers,
    heartbeatMs,
    cataloguesReady,
    clavixUsers,
    clavixProfiles,
    directEvents,
    callLiveEvents,
    liveAccess,
    relayAdmin,
    assistantAgent,
    relayEventKeys,
    classMaxParticipants,
    accountPictures,
  };
}

export type AppPorts = ReturnType<typeof appPorts>;
