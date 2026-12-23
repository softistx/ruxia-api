import { ollamaStatus } from "@softistx/ai-ollama";
import { syncMongoAdapter, syncMongoInvitations } from "@softistx/janus-mongo";
import { MigrationLockedError } from "@softistx/mongo/migrations";
import { startNotifyWorkers } from "@softistx/notify/redis";
import { syncNoticeStore } from "@softistx/notify-mongo";
import { app } from "./app";
import { viewerOf } from "./auth/viewer";
import { serverRelayAdmin } from "./config/call-live";
import {
  serverCallSummaryQueue,
  serverCallSummaryWorker,
} from "./config/call-summaries";
import { appMongo, databaseOf } from "./config/db";
import { serverEmbedder } from "./config/embeddings";
import { env } from "./config/env";
import { serverMedia } from "./config/media";
import { ollamaFetch } from "./config/models";
import { issuer, notifyQueues, serverNotify } from "./config/notify";
import {
  redis,
  serverCallLiveEvents,
  serverDirectEvents,
  serverQueues,
  serverStatuses,
} from "./config/redis";
import { serverVectors } from "./config/vectors";
import { serverWavix } from "./config/wavix";
import {
  serverWebhookDev,
  serverWebhookFetch,
  serverWebhookQueue,
  serverWebhookResolve,
  serverWebhookSealer,
} from "./config/webhooks";
import { serverMailer } from "./mail/mailer";
import { MigrationsOutOfSyncError } from "./migrations/status";
import { TeamDefaults } from "./modules/admin";
import { ArtifactsPurge } from "./modules/artifacts";
import { AttachmentsPurge } from "./modules/attachments";
import {
  CALLS_SWEEP_INTERVAL_MS,
  CallRoomsSweep,
  CallsSweep,
} from "./modules/calls";
import {
  ConversationsPurge,
  PURGE_BATCH,
  PURGE_BUDGET_MS,
  PURGE_DEADLINE_MS,
  PURGE_INTERVAL_MS,
  sweepRuns,
} from "./modules/conversations";
import {
  INTEGRATION_CALLS_SWEEP_INTERVAL_MS,
  INTEGRATION_MESSAGES_PURGE_BATCH,
  INTEGRATION_MESSAGES_PURGE_INTERVAL_MS,
  IntegrationCallsSweep,
  IntegrationMessagesPurge,
  IntegrationWebhookWorker,
  WebhookDelivery,
  WebhookPublisher,
} from "./modules/integration";
import { fallbackName } from "./modules/members";
import {
  intervalTicker,
  ModelsProbe,
  PROBE_INTERVAL_MS,
  PROBE_TIMEOUT_MS,
} from "./modules/models";
import { NoticePublisher, NoticesDigest } from "./modules/notifications";
import {
  AVATAR_PURGE_INTERVAL_MS,
  AVATAR_UNLINKED_TTL_MS,
  AvatarsSweep,
  PersonaAvatarsPurge,
} from "./modules/personas";
import {
  DocumentIndexer,
  ensureVectorIndex,
  IndexingWorker,
  PROJECTS_PURGE_BATCH,
  PROJECTS_PURGE_INTERVAL_MS,
  ProjectsPurge,
} from "./modules/projects";
import {
  SOCIAL_SWEEP_BATCH,
  SOCIAL_SWEEP_INTERVAL_MS,
  SocialSweep,
} from "./modules/social";
import { MessageIndex } from "./modules/social/search.index";
import { STUDIO_PURGE_INTERVAL_MS, StudioDraftsPurge } from "./modules/studio";
import { bootCatalogues } from "./modules/translations";
import {
  clipsOf,
  VOICE_PURGE_BATCH,
  VOICE_PURGE_INTERVAL_MS,
  VoiceClipsPurge,
} from "./modules/voice";

// In development, janus's collections, indexes and validators are synced at
// startup, as the app's are on first use (autoSync); in production
// `bun run db:sync` does both, as a deployment step. The collections are
// synced BEFORE the migrations below: a validator older than a migration's
// fields (`additionalProperties: false`) would refuse its backfill on an
// existing development database.
const development = Bun.env.NODE_ENV !== "production";
if (development) {
  await appMongo.sync();
  await syncMongoAdapter(databaseOf(appMongo));
  await syncMongoInvitations(databaseOf(appMongo));
  await syncNoticeStore(databaseOf(appMongo));
  // The vector index needs MongoDB's search component (`mongot`, deploy/): a
  // development database without it only loses `search_project`.
  try {
    await ensureVectorIndex(appMongo.db.chunks.raw);
  } catch (error) {
    console.warn(`vector index not created: ${(error as Error).message}`);
  }
}

// The API's texts come from the database, written by the migrations: in
// development the pending ones are applied here, anywhere else a pending
// migration stops the server (`bun run db:migrate` runs at deploy). `/ready`
// answers 503 until they are loaded.
try {
  await bootCatalogues(appMongo, { autoMigrate: development });
} catch (error) {
  if (
    !(error instanceof MigrationsOutOfSyncError) &&
    !(error instanceof MigrationLockedError)
  ) {
    throw error;
  }
  console.error(error.message);
  process.exit(1);
}

// The runs live in this process: a message a previous one left STREAMING
// belongs to a run that is gone, and is ended before the first request.
const interrupted = await sweepRuns(appMongo, () => new Date());
if (interrupted > 0) console.warn(`${interrupted} interrupted runs ended`);

if (redis === undefined) console.warn("rate limits off: no REDIS_URL");

// An Ollama model searches the web through SearXNG; without it a persona's web
// search gives an Ollama model nothing (a Claude model searches at its provider).
if (env.SEARXNG_URL === undefined) {
  console.warn("web search off for Ollama models: no SEARXNG_URL");
}

// The Ollama health probe (every 30 s, answer cached in Redis): never started
// by a spec. Without OLLAMA_BASE_URL, or without Redis to keep its answer in,
// it does not run and every Ollama model is unavailable.
if (env.OLLAMA_BASE_URL === undefined) {
  console.warn("ollama probe off: no OLLAMA_BASE_URL");
} else if (redis === undefined) {
  console.warn("ollama probe off: no REDIS_URL");
} else {
  const probe = new ModelsProbe({
    mongo: appMongo,
    status: ollamaStatus,
    statuses: serverStatuses,
    ticker: intervalTicker,
    baseUrl: env.OLLAMA_BASE_URL,
    ...(ollamaFetch && { fetch: ollamaFetch }),
    intervalMs: PROBE_INTERVAL_MS,
    timeoutMs: PROBE_TIMEOUT_MS,
    log: (message) => console.warn(message),
  });
  probe.start();
  // listen drains and exits on these; the timer is unref'd, stopping it is
  // for the tidy shutdown.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => probe.stop());
  }
}

// The daily purge of the conversations deleted more than 30 days ago, with
// their messages and exports: started here only, never by a spec. Its timer is
// unref'd; stopping it is for the tidy shutdown.
const teamDefaults = new TeamDefaults(appMongo);
const purge = new ConversationsPurge({
  mongo: appMongo,
  media: serverMedia,
  attachments: new AttachmentsPurge(appMongo, serverMedia, (message) =>
    console.warn(message),
  ),
  artifacts: new ArtifactsPurge(appMongo),
  ticker: intervalTicker,
  now: () => new Date(),
  restoreWindowMs: teamDefaults.restoreWindowMs,
  intervalMs: PURGE_INTERVAL_MS,
  batch: PURGE_BATCH,
  budgetMs: PURGE_BUDGET_MS,
  deadlineMs: PURGE_DEADLINE_MS,
  log: (message) => console.warn(message),
});
purge.start();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => purge.stop());
}

// The indexing of the projects' documents (queue `indexing`: Redis, or this
// process without REDIS_URL) and the daily purge of deleted projects: started
// here only, never by a spec.
if (redis === undefined)
  console.warn("indexing queue is in-process: no REDIS_URL");
const indexing = new IndexingWorker(
  serverQueues.indexing,
  new DocumentIndexer({
    mongo: appMongo,
    files: serverMedia,
    embedder: serverEmbedder,
    vectors: serverVectors,
    log: (message) => console.warn(message),
  }),
);
indexing.start();
const projectsPurge = new ProjectsPurge({
  mongo: appMongo,
  files: serverMedia,
  vectors: serverVectors,
  ticker: intervalTicker,
  now: () => new Date(),
  restoreWindowMs: teamDefaults.restoreWindowMs,
  intervalMs: PROJECTS_PURGE_INTERVAL_MS,
  batch: PROJECTS_PURGE_BATCH,
  log: (message) => console.warn(message),
});
projectsPurge.start();
// Every few seconds: the calls that rang 30 seconds with nobody to read them
// are missed, and both parties are told.
const callsSweep = new CallsSweep({
  mongo: appMongo,
  events: serverDirectEvents,
  notices: new NoticePublisher(
    { notify: serverNotify, mongo: appMongo, db: databaseOf(appMongo) },
    { iss: issuer, now: () => new Date(), log: (m) => console.warn(m) },
  ),
  now: () => new Date(),
  ticker: intervalTicker,
  intervalMs: CALLS_SWEEP_INTERVAL_MS,
  log: (message) => console.warn(message),
});
callsSweep.start();
// Every few seconds: the group calls drop who went silent, and the empty or
// too long ones end.
new CallRoomsSweep({
  mongo: appMongo,
  events: serverDirectEvents,
  notices: new NoticePublisher(
    { notify: serverNotify, mongo: appMongo, db: databaseOf(appMongo) },
    { iss: issuer, now: () => new Date(), log: (m) => console.warn(m) },
  ),
  relayAdmin: serverRelayAdmin,
  transcriber: serverWavix.transcriber,
  summaries: serverCallSummaryQueue,
  now: () => new Date(),
  ticker: intervalTicker,
  intervalMs: CALLS_SWEEP_INTERVAL_MS,
  log: (message) => console.warn(message),
}).start();
// The summaries of the transcribed calls that ended.
const callSummaries = serverCallSummaryWorker(app.servicesOf);
callSummaries.start();
// The signed webhooks to the consumer apps: the worker delivers them, and the
// sweep below queues the `call.ended` of the calls it ends.
const webhookEvents = new WebhookPublisher({
  mongo: appMongo,
  queue: serverWebhookQueue,
  now: () => new Date(),
  log: (message) => console.warn(message),
});
const webhooks = new IntegrationWebhookWorker(
  serverQueues.integrationWebhooks,
  new WebhookDelivery({
    mongo: appMongo,
    sealer: serverWebhookSealer,
    fetch: serverWebhookFetch,
    resolve: serverWebhookResolve,
    now: () => new Date(),
    dev: serverWebhookDev,
  }),
);
webhooks.start();
// Every few minutes: the integration calls nobody joined for a day end.
new IntegrationCallsSweep({
  mongo: appMongo,
  events: webhookEvents,
  live: serverCallLiveEvents,
  now: () => new Date(),
  ticker: intervalTicker,
  intervalMs: INTEGRATION_CALLS_SWEEP_INTERVAL_MS,
  log: (message) => console.warn(message),
}).start();
// Daily: conversations past an app's retention are deleted, and the ones
// deleted a week ago are removed for good.
new IntegrationMessagesPurge({
  mongo: appMongo,
  now: () => new Date(),
  ticker: intervalTicker,
  intervalMs: INTEGRATION_MESSAGES_PURGE_INTERVAL_MS,
  batch: INTEGRATION_MESSAGES_PURGE_BATCH,
  log: (message) => console.warn(message),
}).start();
// The daily purge of the voice clips nobody transcribed.
const voicePurge = new VoiceClipsPurge({
  clips: clipsOf(
    serverMedia,
    (message) => console.warn(message),
    () => new Date(),
  ),
  ticker: intervalTicker,
  intervalMs: VOICE_PURGE_INTERVAL_MS,
  batch: VOICE_PURGE_BATCH,
  log: (message) => console.warn(message),
});
voicePurge.start();
// Every half minute: the ephemeral messages past their time are deleted and the
// scheduled messages that are due are sent, each as its sender.
const socialSweep = new SocialSweep({
  mongo: appMongo,
  clips: clipsOf(
    serverMedia,
    (message) => console.warn(message),
    () => new Date(),
  ),
  search: new MessageIndex(appMongo),
  scheduledFor: async (senderId) => {
    const member = await appMongo.db.members.findById(senderId);
    if (!member || member.disabledAt) throw new Error("sender is gone");
    const viewer = viewerOf(
      {
        id: member._id,
        email: member.email,
        name: fallbackName(member.email),
        hasSecondFactor: false,
      },
      undefined,
      null,
      null,
      env.SUPER_ADMIN_SUBS.has(member._id),
    );
    return app.servicesOf(viewer, new Request(env.UI_ORIGIN), undefined)
      .scheduled;
  },
  ticker: intervalTicker,
  intervalMs: SOCIAL_SWEEP_INTERVAL_MS,
  batch: SOCIAL_SWEEP_BATCH,
  now: () => new Date(),
  log: (message) => console.warn(message),
});
socialSweep.start();
// The daily sweep of the avatar uploads no persona carries.
const avatarsPurge = new PersonaAvatarsPurge({
  avatars: new AvatarsSweep(appMongo, serverMedia, (message) =>
    console.warn(message),
  ),
  ticker: intervalTicker,
  now: () => new Date(),
  intervalMs: AVATAR_PURGE_INTERVAL_MS,
  ttlMs: AVATAR_UNLINKED_TTL_MS,
  log: (message) => console.warn(message),
});
avatarsPurge.start();
// The daily purge of the studio drafts nobody changed for 30 days.
const studioPurge = new StudioDraftsPurge({
  mongo: appMongo,
  ticker: intervalTicker,
  now: () => new Date(),
  intervalMs: STUDIO_PURGE_INTERVAL_MS,
  log: (message) => console.warn(message),
});
studioPurge.start();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    voicePurge.stop();
    socialSweep.stop();
    avatarsPurge.stop();
    studioPurge.stop();
    projectsPurge.stop();
    void indexing.stop();
    void webhooks.stop();
    void callSummaries.stop();
  });
}

// The notices' delivery (in-app, Web Push) runs in the queues' workers, and the
// 24-hour mail digest of the notices left unread: started here only, never by a
// spec.
const noticeWorkers = startNotifyWorkers(serverNotify, notifyQueues, {
  concurrency: { deliver: 4, push: 4, mail: 1 },
  onFailed: (failure) =>
    console.warn(`notice ${failure.queue} job failed: ${failure.error.name}`),
});
const noticesDigest = new NoticesDigest({
  mongo: appMongo,
  db: databaseOf(appMongo),
  notify: serverNotify,
  mailer: serverMailer({
    url: env.MAIL_URL,
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    tlsServername: env.SMTP_TLS_SERVERNAME,
  }),
  ticker: intervalTicker,
  from: env.MAIL_FROM,
  uiOrigin: env.UI_ORIGIN,
  now: () => new Date(),
  log: (message) => console.warn(message),
});
noticesDigest.start();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    noticesDigest.stop();
    void noticeWorkers.stop({ grace: 5_000 });
  });
}

// In dev, the URL and the route table; in production, the URL alone. On
// SIGINT and SIGTERM, listen drains the requests in flight and exits.
app.listen({
  port: env.PORT,
  onListen: ({ dev, table, url }) =>
    console.log(dev ? table : `listening on ${url}`),
});
