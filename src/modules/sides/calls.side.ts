import { appMongo } from "../../config/db";
import type { Throttle } from "../../limits/ports";
import { CallRoomsService, CallsService } from "../calls";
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
      limit: shared.throttle.callStarts,
      background: deps.auth.background,
      now: deps.now,
    },
    deps.viewer,
  );
}
