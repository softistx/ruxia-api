import { appMongo } from "../src/config/db";
import {
  type DirectEvents,
  localDirectEvents,
} from "../src/modules/social/direct.events";
import type { DirectPorts } from "../src/modules/social/direct.integrity";
import { MessageIndex } from "../src/modules/social/search.index";
import {
  type AfterGroupSend,
  BlocksService,
  CerclesService,
  DirectService,
  FriendLinksService,
  FriendsService,
  GroupMessagesService,
  GroupsService,
  PollsService,
  PresenceService,
  ProfilesService,
  ReportsService,
  ScheduledService,
  SearchService,
  SocialGraph,
} from "../src/modules/social/services";
import type { SocialPorts } from "../src/modules/social/social.integrity";
import { type AuthApp, signedInAccount } from "./auth";
import { sessionViewer } from "./execute";
import { recordedNotices } from "./notify";

// The members' names read straight from the collection, as the real port does.
export const memberNames: SocialPorts["names"] = async (ids) => {
  const found = await appMongo.db.members.findMany({
    filter: { _id: { $in: [...ids] } },
  });
  const names = new Map(found.map((m) => [m._id, m.name]));
  return ids.map((id) => ({ id, name: names.get(id) ?? "" }));
};

// The picture URLs read straight from the collection, as the real port does.
export const memberPictures: SocialPorts["pictures"] = async (ids) => {
  const found = await appMongo.db.members.findMany({
    filter: { _id: { $in: [...ids] } },
  });
  const urls = new Map(found.map((m) => [m._id, m.picture]));
  return ids.map((id) => ({ id, url: urls.get(id) ?? null }));
};

// The social services of one signed-in member, over a real account. `limit`
// stands for the member's social bucket (unlimited by default).
export async function personOf(
  kit: AuthApp,
  options: {
    name?: string;
    handle?: string | null;
    limit?: SocialPorts["limit"];
    now?: () => Date;
    // Shared by the people of one spec, so that they hear each other.
    events?: DirectEvents;
    voice?: Partial<DirectPorts["voice"]>;
    // Where the notices of the person's actions go (recorded by default).
    notices?: SocialPorts["notices"];
    // How many Cercles the person may create (3 by default).
    cercleQuota?: number;
  } = {},
) {
  const { name = "Ada", handle = null } = options;
  const account = await signedInAccount(kit, { name });
  const viewer = await sessionViewer(kit, account.token);
  const ports: SocialPorts = {
    names: memberNames,
    pictures: memberPictures,
    limit: options.limit ?? (() => async () => {}),
    notices: options.notices ?? recordedNotices(),
    now: options.now ?? (() => kit.clock.now()),
  };
  const graph = new SocialGraph(appMongo, ports);
  const friends = new FriendsService(appMongo, graph, ports, viewer);
  const events = options.events ?? localDirectEvents();
  const presence = new PresenceService(
    appMongo,
    { now: ports.now, events },
    viewer,
  );
  const direct = new DirectService(
    appMongo,
    graph,
    presence,
    {
      search: new MessageIndex(appMongo),
      seal: (id, text) => `sealed:${id}:${text}`,
      unseal: (id, sealed) =>
        sealed.startsWith(`sealed:${id}:`)
          ? sealed.slice(`sealed:${id}:`.length)
          : null,
      events,
      voice: {
        read: async () => ({ bytes: new Uint8Array([1]), type: "audio/webm" }),
        adopt: async () => {},
        release: async () => {},
        transcribe: async () => "bonjour",
        ...options.voice,
      },
      notices: ports.notices,
      now: ports.now,
    },
    viewer,
  );
  const groupPorts = {
    search: new MessageIndex(appMongo),
    seal: (id: string, text: string) => `sealed:${id}:${text}`,
    unseal: (id: string, sealed: string) =>
      sealed.startsWith(`sealed:${id}:`)
        ? sealed.slice(`sealed:${id}:`.length)
        : null,
    events,
    voice: {
      read: async () => ({ bytes: new Uint8Array([1]), type: "audio/webm" }),
      adopt: async () => {},
      release: async () => {},
      transcribe: async () => "bonjour",
      ...options.voice,
    },
    notices: ports.notices,
    now: ports.now,
    names: memberNames,
    limit: ports.limit,
    adults: async (ids: readonly string[]) =>
      new Set(
        (
          await appMongo.db.members.findMany({
            filter: { _id: { $in: [...ids] }, adultConfirmedAt: { $ne: null } },
          })
        ).map((m) => m._id),
      ),
    // A spec's background work runs at once and is awaited.
    background: { run: (_name: string, task: () => Promise<void>) => task() },
  };
  const groups = new GroupsService(appMongo, graph, groupPorts, viewer);
  const afterGroup: { run: AfterGroupSend } = { run: () => undefined };
  const groupMessages = new GroupMessagesService(
    appMongo,
    groups,
    groupPorts,
    afterGroup,
    viewer,
  );
  const cercles = new CerclesService(
    appMongo,
    graph,
    { ...groupPorts, quota: async () => options.cercleQuota ?? 3 },
    viewer,
  );
  const reports = new ReportsService(
    appMongo,
    groups,
    cercles,
    groupPorts,
    viewer,
  );
  const polls = new PollsService(
    appMongo,
    graph,
    groups,
    direct,
    groupMessages,
    { events, now: ports.now },
    viewer,
  );
  const scheduled = new ScheduledService(
    appMongo,
    groups,
    direct,
    groupMessages,
    { seal: groupPorts.seal, unseal: groupPorts.unseal, now: ports.now },
    viewer,
  );
  const search = new SearchService(
    appMongo,
    graph,
    cercles,
    {
      unseal: groupPorts.unseal,
      names: memberNames,
      adults: groupPorts.adults,
      now: ports.now,
    },
    viewer,
  );
  const person = {
    id: account.userId,
    polls,
    scheduled,
    search,
    viewer,
    groups,
    cercles,
    reports,
    groupMessages,
    groupPorts,
    afterGroup,
    direct,
    presence,
    events,
    graph,
    friends,
    profiles: new ProfilesService(appMongo, graph, ports, viewer),
    blocks: new BlocksService(appMongo, graph, ports, viewer),
    links: new FriendLinksService(
      appMongo,
      graph,
      ports,
      (otherId, memberId) => friends.befriend(otherId, memberId),
      viewer,
    ),
  };
  if (handle) await person.profiles.set(handle, null);
  return person;
}

export type Person = Awaited<ReturnType<typeof personOf>>;

// A handle no other spec run took.
export const uniqueHandle = (prefix = "spec") =>
  `${prefix}_${Bun.randomUUIDv7().replace(/-/g, "").slice(-10)}`;

export async function clearSocial() {
  await Promise.all([
    appMongo.db.profiles.raw.deleteMany({}),
    appMongo.db.friendships.raw.deleteMany({}),
    appMongo.db.blocks.raw.deleteMany({}),
    appMongo.db.friendLinks.raw.deleteMany({}),
    appMongo.db.directConversations.raw.deleteMany({}),
    appMongo.db.directMessages.raw.deleteMany({}),
    appMongo.db.presenceSettings.raw.deleteMany({}),
    appMongo.db.aiSettings.raw.deleteMany({}),
    appMongo.db.messageTranslations.raw.deleteMany({}),
    appMongo.db.groups.raw.deleteMany({}),
    appMongo.db.groupMemories.raw.deleteMany({}),
    appMongo.db.cercles.raw.deleteMany({}),
    appMongo.db.cercleChannels.raw.deleteMany({}),
    appMongo.db.reports.raw.deleteMany({}),
    appMongo.db.polls.raw.deleteMany({}),
    appMongo.db.pollVotes.raw.deleteMany({}),
    appMongo.db.scheduledMessages.raw.deleteMany({}),
    appMongo.db.messageSearch.raw.deleteMany({}),
  ]);
}
