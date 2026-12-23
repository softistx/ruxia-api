import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import type { Throttle } from "../../limits/throttle";
import type { BudgetsService } from "../budgets";
import {
  endRoomsOf,
  leaveRoomsOf,
  type RoomScope,
} from "../calls/calls.rooms.utils";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";
import type { NoticePort } from "../notifications";
import { MessageIndex } from "../social/search.index";
import {
  FriendsService,
  PresenceService,
  SocialGraph,
} from "../social/services";
import { clipsOf, speechToText } from "../voice";
import { type ServiceDeps, statusWarning } from "./deps";

export type SocialShared = {
  members: MembersService;
  throttle: Throttle;
  notices: NoticePort;
  modelCatalogue: ModelsService;
  budgets: BudgetsService;
  cercleQuota: () => Promise<number>;
};

// What the social services are made from: their ports, the graph and the
// parts the direct and group messages are built on.
export function socialFoundation(deps: ServiceDeps, shared: SocialShared) {
  const ports = {
    names: (ids: readonly string[]) => shared.members.namesOf(ids),
    pictures: (ids: readonly string[]) => shared.members.picturesOf(ids),
    limit: (viewerId: string) => shared.throttle.social(viewerId),
    notices: shared.notices,
    now: deps.now,
  };
  const graph = new SocialGraph(appMongo, ports);
  const friends = new FriendsService(appMongo, graph, ports, deps.viewer);
  const presence = new PresenceService(
    appMongo,
    { now: deps.now, events: deps.directEvents },
    deps.viewer,
  );
  const clips = clipsOf(
    deps.media,
    (message) => statusWarning("voice", message),
    deps.now,
  );
  const speech = speechToText({
    clips,
    voice: deps.voice,
    throttle: shared.throttle,
    viewer: deps.viewer,
    signal: deps.request.signal,
  });
  const directPorts = {
    search: new MessageIndex(appMongo),
    seal: directSealer.seal,
    unseal: directSealer.unseal,
    events: deps.directEvents,
    voice: {
      read: (ownerId: string, key: string) => clips.read(ownerId, key),
      adopt: (ownerId: string, key: string, conversationId: string) =>
        clips.adopt(ownerId, key, conversationId),
      release: (ownerId: string, key: string) => clips.release(ownerId, key),
      transcribe: async (audio: { bytes: Uint8Array; type: string }) =>
        speech.transcribeAudio(audio).then(
          (heard) => heard.text,
          () => null,
        ),
    },
    notices: shared.notices,
    now: deps.now,
  };
  const callPorts = {
    mongo: appMongo,
    events: deps.directEvents,
    notices: shared.notices,
    relayAdmin: deps.relayAdmin,
    transcriber: deps.wavix.transcriber,
    summaries: deps.callSummaries,
    now: deps.now,
  };
  const groupPorts = {
    ...directPorts,
    leaveCalls: (scope: RoomScope, memberId: string) =>
      leaveRoomsOf(callPorts, scope, memberId),
    endCalls: (scope: RoomScope, by: string) =>
      endRoomsOf(callPorts, scope, by),
    names: ports.names,
    limit: ports.limit,
    // Who may enter an 18+ space: a super admin who confirmed being an adult.
    adults: async (ids: readonly string[]) =>
      new Set(
        (
          await appMongo.db.members.findMany({
            filter: {
              _id: { $in: ids.filter(deps.superAdmins) },
              adultConfirmedAt: { $ne: null },
            },
          })
        ).map((m) => m._id),
      ),
    background: deps.auth.background,
  };
  return {
    ports,
    graph,
    friends,
    presence,
    clips,
    directPorts,
    groupPorts,
  };
}
