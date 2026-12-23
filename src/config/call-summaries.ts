import type { Viewer } from "../auth/viewer";
import {
  CallSummaries,
  CallSummaryWorker,
  CallTranscriptLines,
  callSummaryQueue,
} from "../modules/calls";
import type { Services } from "../modules/services";
import { AiSettingsService, CallSummaryPosts } from "../modules/social";
import { brainViewer } from "../modules/voice/voice.brain.utils";
import { appMongo } from "./db";
import { directSealer } from "./direct";
import { env } from "./env";
import { serverDirectEvents, serverQueues } from "./redis";
import { transcriptSealer } from "./transcripts";

// Where an ended, transcribed call waits for its summary: the `callSummaries`
// queue.
export const serverCallSummaryQueue = callSummaryQueue(
  serverQueues.callSummaries,
  (message) => console.warn(message),
);

// The worker that writes and posts the call summaries. The model call is paid
// by a participant, through that member's own services.
export function serverCallSummaryWorker(
  servicesOf: (
    viewer: Viewer,
    request: Request,
    clientIp: string | undefined,
  ) => Services,
) {
  const servicesFor = (id: string) =>
    servicesOf(
      brainViewer(id, env.SUPER_ADMIN_SUBS.has(id)),
      new Request(env.UI_ORIGIN),
      undefined,
    );
  const now = () => new Date();
  return new CallSummaryWorker(
    serverQueues.callSummaries,
    new CallSummaries({
      mongo: appMongo,
      lines: new CallTranscriptLines({
        mongo: appMongo,
        unseal: transcriptSealer.unseal,
        names: (ids) => servicesFor(ids[0] ?? "").members.namesOf(ids),
      }),
      posts: new CallSummaryPosts({
        mongo: appMongo,
        seal: directSealer.seal,
        events: serverDirectEvents,
        now,
      }),
      runner: {
        run: (input) => servicesFor(input.requesterId).aiRunner.run(input),
      },
      optedOut: (ids) => new AiSettingsService(appMongo, null).optedOut(ids),
      warn: (message) => console.warn(message),
    }),
  );
}
