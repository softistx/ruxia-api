import { appMongo } from "../src/config/db";
import {
  BlocksService,
  FriendLinksService,
  FriendsService,
  ProfilesService,
  SocialGraph,
} from "../src/modules/social/services";
import type { SocialPorts } from "../src/modules/social/social.integrity";
import { type AuthApp, signedInAccount } from "./auth";
import { sessionViewer } from "./execute";

// The members' names read straight from the collection, as the real port does.
export const memberNames: SocialPorts["names"] = async (ids) => {
  const found = await appMongo.db.members.findMany({
    filter: { _id: { $in: [...ids] } },
  });
  const names = new Map(found.map((m) => [m._id, m.name]));
  return ids.map((id) => ({ id, name: names.get(id) ?? "" }));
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
  } = {},
) {
  const { name = "Ada", handle = null } = options;
  const account = await signedInAccount(kit, { name });
  const viewer = await sessionViewer(kit, account.token);
  const ports: SocialPorts = {
    names: memberNames,
    limit: options.limit ?? (() => async () => {}),
    now: options.now ?? (() => kit.clock.now()),
  };
  const graph = new SocialGraph(appMongo, ports);
  const friends = new FriendsService(appMongo, graph, ports, viewer);
  const person = {
    id: account.userId,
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
  ]);
}
