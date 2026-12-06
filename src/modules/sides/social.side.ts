import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import type { Throttle } from "../../limits/throttle";
import type { MembersService } from "../members";
import type { NoticePort } from "../notifications";
import {
  BlocksService,
  DirectService,
  FriendLinksService,
  FriendsService,
  PresenceService,
  ProfilesService,
  SocialGraph,
} from "../social/services";
import { clipsOf, speechToText } from "../voice";
import { type ServiceDeps, statusWarning } from "./deps";

// The profiles, friends, blocks and friend links.
export function socialSide(
  deps: ServiceDeps,
  shared: {
    members: MembersService;
    throttle: Throttle;
    notices: NoticePort;
  },
) {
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
  const direct = new DirectService(
    appMongo,
    graph,
    presence,
    {
      seal: directSealer.seal,
      unseal: directSealer.unseal,
      events: deps.directEvents,
      voice: {
        read: (ownerId, key) => clips.read(ownerId, key),
        adopt: (ownerId, key, conversationId) =>
          clips.adopt(ownerId, key, conversationId),
        release: (ownerId, key) => clips.release(ownerId, key),
        // No speech server, or no words heard: the clip is sent without text.
        transcribe: async (audio) =>
          speech.transcribeAudio(audio).then(
            (heard) => heard.text,
            () => null,
          ),
      },
      notices: shared.notices,
      now: deps.now,
    },
    deps.viewer,
  );
  return {
    direct,
    presence,
    directEvents: deps.directEvents,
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
