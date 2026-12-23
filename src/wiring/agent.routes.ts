import { appMongo } from "../config/db";
import { transcriptSealer } from "../config/transcripts";
import { serverBrainCredential } from "../config/voice-brain";
import type { Base } from "../http/context";
import {
  CallTranscriptsService,
  CaptionTranslator,
  transcriptsRoute,
} from "../modules/calls";
import { conversationOwnerOf } from "../modules/conversations";
import { roomBrain } from "../modules/sides/assistant-brain.side";
import { AiSettingsService } from "../modules/social/services/ai-settings.service";
import {
  BrainService,
  brainRoute,
  brainSessionsOf,
  brainViewer,
} from "../modules/voice";
import type { AppOptions } from "./options";
import type { AppPorts } from "./ports";
import type { ServicesOf } from "./services";

// The routes the voice agents call, behind their own bearer secret.
export function agentRoutes(
  app: Base,
  options: AppOptions,
  ports: AppPorts,
  servicesOf: ServicesOf,
) {
  const {
    auth,
    superAdmins,
    now,
    runtime,
    heartbeatMs,
    adapters,
    directEvents,
  } = ports;
  // The services of a member the voice brain acts for.
  const brainServices = (memberId: string) =>
    servicesOf(
      brainViewer(memberId, superAdmins(memberId)),
      new Request("https://brain.invalid"),
      undefined,
    );
  return (
    app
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
  );
}
