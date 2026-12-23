import { appMongo } from "../../config/db";
import { transcriptSealer } from "../../config/transcripts";
import type { Throttle } from "../../limits/ports";
import type { BudgetsService } from "../budgets";
import {
  CallCaptionsService,
  CallRoomsService,
  CallsService,
  CallTranscriptionService,
  CallTranscriptLines,
  type CallTranscriptLinesPorts,
} from "../calls";
import { CallAssistantService } from "../calls/calls.assistant.service";
import type { ModelsService } from "../models";
import type { NoticePort } from "../notifications";
import type { SocialGraph } from "../social/services/graph.service";
import type { GroupsService } from "../social/services/groups.service";
import type { ServiceDeps } from "./deps";

// The calls' signalling of one request: the social graph's block and card
// reads, the member's live stream and the Wavix relay's tokens.
export function callsSide(
  deps: ServiceDeps,
  graph: SocialGraph,
  shared: { notices: NoticePort; throttle: Throttle },
) {
  return new CallsService(
    {
      mongo: appMongo,
      wavix: deps.wavix,
      graph,
      events: deps.directEvents,
      notices: shared.notices,
      summaries: deps.callSummaries,
      limit: shared.throttle.callStarts,
      now: deps.now,
    },
    deps.viewer,
  );
}

// The group calls of one request: the viewer's groups and channels, the live
// stream and the relay (tokens and, for removals, its admin API).
export function callRoomsSide(
  deps: ServiceDeps,
  social: { graph: SocialGraph; groups: GroupsService },
  shared: { notices: NoticePort; throttle: Throttle },
) {
  return new CallRoomsService(
    {
      mongo: appMongo,
      wavix: deps.wavix,
      graph: social.graph,
      groups: social.groups,
      events: deps.directEvents,
      notices: shared.notices,
      relayAdmin: deps.relayAdmin,
      transcriber: deps.wavix.transcriber,
      summaries: deps.callSummaries,
      limit: shared.throttle.callStarts,
      background: deps.auth.background,
      now: deps.now,
    },
    deps.viewer,
  );
}

// Transcription and captions of one request, on the calls and group calls above.
export function callTranscriptionSide(
  deps: ServiceDeps,
  rooms: { calls: CallsService; rooms: CallRoomsService },
  shared: { throttle: Throttle },
) {
  return new CallTranscriptionService(
    {
      mongo: appMongo,
      wavix: deps.wavix,
      events: deps.directEvents,
      background: deps.auth.background,
      limit: shared.throttle.transcriptionStarts,
      now: deps.now,
      ...rooms,
    },
    deps.viewer,
  );
}

// What was said in the viewer's calls, to read again.
export function callCaptionsSide(
  deps: ServiceDeps,
  rooms: { calls: CallsService; rooms: CallRoomsService },
) {
  return new CallCaptionsService(
    { mongo: appMongo, unseal: transcriptSealer.unseal, ...rooms },
    deps.viewer,
  );
}

// The assistant invited into the calls above.
export function callAssistantSide(
  deps: ServiceDeps,
  rooms: { calls: CallsService; rooms: CallRoomsService },
  shared: {
    groups: GroupsService;
    throttle: Throttle;
    modelCatalogue: ModelsService;
    budgets: BudgetsService;
  },
) {
  return new CallAssistantService(
    {
      mongo: appMongo,
      events: deps.directEvents,
      agent: deps.assistantAgent,
      limit: shared.throttle.assistantInvites,
      now: deps.now,
      groups: shared.groups,
      models: shared.modelCatalogue,
      withinBudget: (memberId, provider) =>
        shared.budgets.withinBudget(memberId, provider),
      ...rooms,
    },
    deps.viewer,
  );
}

// The call services of one request.
export function callSides(
  deps: ServiceDeps,
  social: { graph: SocialGraph; groups: GroupsService },
  shared: {
    notices: NoticePort;
    throttle: Throttle;
    names: CallTranscriptLinesPorts["names"];
    modelCatalogue: ModelsService;
    budgets: BudgetsService;
  },
) {
  const calls = callsSide(deps, social.graph, shared);
  const callRooms = callRoomsSide(deps, social, shared);
  return {
    calls,
    callRooms,
    // Behind a call summary message, itself read by its conversation only.
    callTranscriptLines: new CallTranscriptLines({
      mongo: appMongo,
      unseal: transcriptSealer.unseal,
      names: shared.names,
    }),
    callCaptions: callCaptionsSide(deps, { calls, rooms: callRooms }),
    callAssistant: callAssistantSide(
      deps,
      { calls, rooms: callRooms },
      { ...shared, groups: social.groups },
    ),
    callTranscription: callTranscriptionSide(
      deps,
      { calls, rooms: callRooms },
      shared,
    ),
  };
}
