import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import {
  type AfterDirectSend,
  type AfterGroupSend,
  BlocksService,
  CerclesService,
  DirectService,
  FriendLinksService,
  GroupMessagesService,
  GroupsService,
  PollsService,
  ProfilesService,
  ReportsService,
  ScheduledService,
  SearchService,
} from "../social/services";
import type { ServiceDeps } from "./deps";
import { socialAnswering } from "./social-answering.side";
import { type SocialShared, socialFoundation } from "./social-ports.side";

// The profiles, friends, blocks and friend links.
export function socialSide(deps: ServiceDeps, shared: SocialShared) {
  const foundation = socialFoundation(deps, shared);
  const { ports, graph, friends, presence, clips, directPorts, groupPorts } =
    foundation;
  // The call assistant is made after the services it answers through, and
  // fills this hook and the groups' one.
  const afterDirect: { run: AfterDirectSend } = { run: () => undefined };
  const direct = new DirectService(
    appMongo,
    graph,
    presence,
    directPorts,
    afterDirect,
    deps.viewer,
  );
  const groups = new GroupsService(appMongo, graph, groupPorts, deps.viewer);
  const cercles = new CerclesService(
    appMongo,
    graph,
    { ...groupPorts, quota: shared.cercleQuota },
    deps.viewer,
  );
  const reports = new ReportsService(
    appMongo,
    groups,
    cercles,
    groupPorts,
    deps.viewer,
  );
  // The persona service is made after the messages service it reacts to, and
  // fills this hook.
  const after: { run: AfterGroupSend } = { run: () => undefined };
  const groupMessages = new GroupMessagesService(
    appMongo,
    groups,
    groupPorts,
    after,
    deps.viewer,
  );
  const answering = socialAnswering(deps, shared, {
    ...foundation,
    direct,
    groups,
    groupMessages,
    after,
    afterDirect,
  });
  const { groupPersonas, aiSettings, aiRunner, aiAssist, assistantCaptions } =
    answering;
  const polls = new PollsService(
    appMongo,
    graph,
    groups,
    direct,
    groupMessages,
    { events: deps.directEvents, now: deps.now },
    deps.viewer,
  );
  const scheduled = new ScheduledService(
    appMongo,
    groups,
    direct,
    groupMessages,
    { seal: directSealer.seal, unseal: directSealer.unseal, now: deps.now },
    deps.viewer,
  );
  const search = new SearchService(
    appMongo,
    graph,
    cercles,
    {
      unseal: directSealer.unseal,
      names: ports.names,
      adults: groupPorts.adults,
      now: deps.now,
    },
    deps.viewer,
  );
  return {
    direct,
    polls,
    scheduled,
    search,
    clips,
    groups,
    cercles,
    reports,
    groupMessages,
    groupPersonas,
    aiSettings,
    aiAssist,
    aiRunner,
    presence,
    assistantCaptions,
    directEvents: deps.directEvents,
    graph,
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
