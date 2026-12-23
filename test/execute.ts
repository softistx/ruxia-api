import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { execute } from "graphql";
import type { Viewer } from "../src/auth/viewer";
import { noClavixUsers } from "../src/config/clavix-users";
import { schema } from "../src/http/schema";
import { unthrottled } from "../src/limits/throttle";
import { noAssistantAgent } from "../src/modules/calls/calls.assistant.agent";
import { conversationsRuntime } from "../src/modules/conversations";
import { localCallLiveEvents } from "../src/modules/integration";
import { noStatuses } from "../src/modules/models";
import { services } from "../src/modules/services";
import { localDirectEvents } from "../src/modules/social";
import { noVoice, noWavix } from "../src/modules/voice";
import type { AuthApp } from "./auth";
import { noRelayAdmin, specLiveAccess } from "./call-live";
import { fakeAdapters } from "./conversations";
import { janusViewer } from "./janus-viewer";
import { noMcpConnector } from "./mcp";
import { memoryBucket } from "./media";
import { SPEC_ISS, testNotify } from "./notify";
import { specProfiles } from "./profiles";
import { noWebSearch } from "./web-search";
import { noWebhookEvents } from "./webhooks";

// Runs an operation in process, as `viewer`, with the resolvers of /graphql
// and no HTTP in between.
export async function executeAs<D, V extends Record<string, unknown>>(
  kit: Pick<AuthApp, "auth" | "projects">,
  viewer: Viewer | null,
  document: TypedDocumentNode<D, V>,
  variables?: V,
) {
  const request = new Request("https://spec.ruxia.test/graphql");
  const result = await execute({
    schema,
    document,
    ...(variables && { variableValues: variables }),
    contextValue: {
      viewer,
      services: services({
        auth: kit.auth,
        request,
        viewer,
        throttle: unthrottled,
        clientIp: undefined,
        superAdmins: (id) => (id === viewer?.id ? viewer.superAdmin : true),
        statuses: noStatuses,
        adapters: fakeAdapters(),
        webSearch: noWebSearch,
        titleModelId: "claude-haiku-5-5",
        runtime: conversationsRuntime({ maxRunMs: 60_000 }),
        observers: [],
        media: memoryBucket().bucket,
        embedder: kit.projects.embedder,
        vectors: kit.projects.vectors,
        indexQueue: kit.projects.queue,
        mcp: noMcpConnector,
        voice: noVoice,
        wavix: noWavix,
        assistantAgent: noAssistantAgent,
        webhookEvents: noWebhookEvents,
        webhookDev: true,
        clavixUsers: noClavixUsers,
        clavixProfiles: specProfiles,
        directEvents: localDirectEvents(),
        callLiveEvents: localCallLiveEvents(),
        liveAccess: specLiveAccess,
        relayAdmin: noRelayAdmin,
        relayEvents: false,
        callSummaries: { enqueue: async () => {} },
        classMaxParticipants: 250,
        notify: testNotify().notify,
        noticeIss: SPEC_ISS,
        now: () => new Date(),
      }),
    },
  });
  return {
    data: (result.data ?? undefined) as D | undefined,
    ...(result.errors && { errors: result.errors }),
  };
}

// The viewer of the account's own session.
export const sessionViewer = async (
  kit: Pick<AuthApp, "auth">,
  token: string,
) => {
  const viewer = await janusViewer(kit.auth)(
    new Request("https://spec.ruxia.test/graphql", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  if (!viewer) throw new Error("no session for the viewer");
  return viewer;
};
