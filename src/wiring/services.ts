import type { Viewer } from "../auth/viewer";
import { issuer } from "../config/notify";
import { serverWebhookDev } from "../config/webhooks";
import { services } from "../modules/services";
import type { AppPorts } from "./ports";

// The services of a request: what every request shares, bound to its viewer,
// its request and its client address.
export function servicesFactory(ports: AppPorts) {
  const shared = {
    auth: ports.auth,
    throttle: ports.throttle,
    statuses: ports.statuses,
    adapters: ports.adapters,
    webSearch: ports.webSearch,
    titleModelId: ports.titleModelId,
    runtime: ports.runtime,
    observers: ports.observers,
    media: ports.media,
    embedder: ports.embedder,
    vectors: ports.vectors,
    indexQueue: ports.indexQueue,
    callSummaries: ports.callSummaries,
    mcp: ports.mcp,
    voice: ports.voice,
    wavix: ports.wavix,
    webhookEvents: ports.webhookEvents,
    webhookDev: serverWebhookDev,
    clavixUsers: ports.clavixUsers,
    clavixProfiles: ports.clavixProfiles,
    directEvents: ports.directEvents,
    callLiveEvents: ports.callLiveEvents,
    liveAccess: ports.liveAccess,
    relayAdmin: ports.relayAdmin,
    assistantAgent: ports.assistantAgent,
    relayEvents: ports.relayEventKeys.length > 0,
    classMaxParticipants: ports.classMaxParticipants,
    notify: ports.notify,
    noticeIss: issuer,
    superAdmins: ports.superAdmins,
    now: ports.now,
  };
  return (viewer: Viewer | null, request: Request, ip: string | undefined) =>
    services({ ...shared, request, viewer, clientIp: ip });
}

export type ServicesOf = ReturnType<typeof servicesFactory>;
