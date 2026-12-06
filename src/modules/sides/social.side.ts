import { appMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import type { MembersService } from "../members";
import {
  BlocksService,
  FriendLinksService,
  FriendsService,
  ProfilesService,
  SocialGraph,
} from "../social/services";
import type { ServiceDeps } from "./deps";

// The profiles, friends, blocks and friend links.
export function socialSide(
  deps: ServiceDeps,
  shared: { members: MembersService; throttle: Throttle },
) {
  const ports = {
    names: (ids: readonly string[]) => shared.members.namesOf(ids),
    limit: (viewerId: string) => shared.throttle.social(viewerId),
    now: deps.now,
  };
  const graph = new SocialGraph(appMongo, ports);
  const friends = new FriendsService(appMongo, graph, ports, deps.viewer);
  return {
    profiles: new ProfilesService(appMongo, graph, ports, deps.viewer),
    friends,
    blocks: new BlocksService(appMongo, graph, ports, deps.viewer),
    friendLinks: new FriendLinksService(
      appMongo,
      graph,
      ports,
      (otherId, memberId) => friends.befriend(otherId, memberId),
      deps.viewer,
    ),
    socialPorts: ports,
  };
}
