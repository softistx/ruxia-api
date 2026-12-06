import type { AppMongo } from "../../../config/db";
import { profileRequired } from "../social.errors";
import type { SocialPorts } from "../social.integrity";
import { blockKey, pairKey } from "../social.rules";
import {
  type FriendState,
  type ProfileView,
  relationshipOf,
} from "../social.utils";

// What the viewer stands for with other members, read only: who is a friend,
// who asked, who is blocked, and the profile cards built from it. The services
// that write build on it; the viewer's id is given, never read from a request.
export class SocialGraph {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly ports: Pick<SocialPorts, "names" | "pictures">,
  ) {}

  // The viewer's pseudo: a social action before it is 409 `profile-required`.
  async requireProfile(viewerId: string) {
    const profile = await this.mongo.db.profiles.findById(viewerId);
    if (!profile) throw profileRequired();
    return profile;
  }

  // Whether either of the two blocked the other.
  async blocked(a: string, b: string) {
    return (
      (await this.mongo.db.blocks.count({
        _id: { $in: [blockKey(a, b), blockKey(b, a)] },
      })) > 0
    );
  }

  // The members who blocked, or are blocked by, the viewer, among `ids`.
  async blockedAmong(viewerId: string, ids: readonly string[]) {
    const keys = ids.flatMap((id) => [
      blockKey(viewerId, id),
      blockKey(id, viewerId),
    ]);
    const found = await this.mongo.db.blocks.findMany({
      filter: { _id: { $in: keys } },
    });
    return new Set(
      found.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId)),
    );
  }

  // The profile cards of these members as the viewer sees them, in the order
  // asked. A blocked member the viewer blocked reads BLOCKED; one who blocked
  // the viewer is a card like any other (the callers hide them first).
  async cards(
    viewerId: string,
    ids: readonly string[],
    only?: FriendState,
    // Whose picture shows: the viewer's and their friends' (default), or also
    // the other side of a direct conversation, whom the viewer may have left.
    pictures: "friends" | "participants" = "friends",
  ): Promise<ProfileView[]> {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const [profiles, names, links, friendships, blocks] = await Promise.all([
      this.mongo.db.profiles.findMany({ filter: { _id: { $in: unique } } }),
      this.ports.names(unique),
      this.ports.pictures(unique),
      this.mongo.db.friendships.findMany({
        filter: {
          _id: {
            $in: unique
              .filter((id) => id !== viewerId)
              .map((id) => pairKey(viewerId, id)),
          },
        },
      }),
      this.mongo.db.blocks.findMany({
        filter: { blockerId: viewerId, blockedId: { $in: unique } },
      }),
    ]);
    const profileOf = new Map(profiles.map((p) => [p._id, p]));
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const pictureOf = new Map(links.map((p) => [p.id, p.url]));
    const friendshipOf = new Map(friendships.map((f) => [f._id, f]));
    const blockedByViewer = new Set(blocks.map((b) => b.blockedId));
    return ids.map((id) => {
      const profile = profileOf.get(id);
      const friendship = friendshipOf.get(pairKey(viewerId, id));
      const relationship: FriendState =
        only ??
        (id === viewerId
          ? "SELF"
          : blockedByViewer.has(id)
            ? "BLOCKED"
            : friendship
              ? relationshipOf(friendship, viewerId)
              : "NONE");
      return {
        memberId: id,
        handle: profile?.handle ?? null,
        name: nameOf.get(id) ?? "",
        bio: profile?.bio ?? "",
        pictureUrl:
          relationship === "SELF" ||
          relationship === "FRIEND" ||
          (pictures === "participants" && relationship !== "BLOCKED")
            ? (pictureOf.get(id) ?? null)
            : null,
        relationship,
        requestId:
          friendship?.status === "PENDING" && relationship !== "BLOCKED"
            ? friendship._id
            : null,
        handleChangeableAt: null,
      };
    });
  }

  async card(viewerId: string, id: string, only?: FriendState) {
    const [card] = await this.cards(viewerId, [id], only);
    if (!card) throw new Error("social: a card was not built");
    return card;
  }
}
