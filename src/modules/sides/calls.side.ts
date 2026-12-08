import { appMongo } from "../../config/db";
import { CallsService } from "../calls";
import type { SocialGraph } from "../social/services/graph.service";
import type { ServiceDeps } from "./deps";

// The calls' signalling of one request: the social graph's block and card
// reads, the member's live stream and the Wavix relay's tokens.
export function callsSide(deps: ServiceDeps, graph: SocialGraph) {
  return new CallsService(
    {
      mongo: appMongo,
      wavix: deps.wavix,
      graph,
      events: deps.directEvents,
      now: deps.now,
    },
    deps.viewer,
  );
}
