import { isAdmin, type Role } from "../../../auth/access";
import type { AppMongo } from "../../../config/db";
import { blockKey, pairKey } from "../social.rules";

// Who may see whose Clavix picture (`GET /media/accounts/:accountId/picture`),
// the same people the GraphQL cards show it to (`SocialGraph.cards`): the
// member's own, their friends', the other side of a direct conversation, the
// members of a group or of a Cercle they share. An administrator reads the
// roster (`Member.pictureUrl`), so every member's too. A member either side
// blocked sees no picture. No guard beyond that: the answer is a yes or a no,
// and the route turns a no into the 404 of a missing picture.
export class PictureAccess {
  constructor(private readonly mongo: AppMongo) {}

  async mayView(
    viewer: { id: string; role: Role | null },
    accountId: string,
  ): Promise<boolean> {
    if (viewer.role === null) return false;
    if (viewer.id === accountId) return true;
    if (isAdmin(viewer.role)) return true;
    const blocked = await this.mongo.db.blocks.count({
      _id: {
        $in: [blockKey(viewer.id, accountId), blockKey(accountId, viewer.id)],
      },
    });
    if (blocked > 0) return false;
    const pair = pairKey(viewer.id, accountId);
    const [friends, direct, groups, cercles] = await Promise.all([
      this.mongo.db.friendships.count({ _id: pair, status: "ACCEPTED" }),
      this.mongo.db.directConversations.count({ _id: pair }),
      this.mongo.db.groups.count({
        "members.memberId": { $all: [viewer.id, accountId] },
      }),
      this.mongo.db.cercles.count({
        "members.memberId": { $all: [viewer.id, accountId] },
      }),
    ]);
    return friends + direct + groups + cercles > 0;
  }
}
