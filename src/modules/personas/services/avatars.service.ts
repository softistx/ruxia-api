import { ObjectId } from "mongodb";
import type { AppMongo } from "../../../config/db";
import type { AvatarClaims } from "../personas.integrity";

// The avatar files of the personas, for the media routes (`personas.media.ts`):
// who uploaded a key, and who may read it. A key is read by its uploader, by
// the owner of a persona that carries it, by a member of a group the persona
// was invited into, and by anyone for a TEAM persona that carries it, deleted
// or not (a conversation keeps showing the avatar).
// Never an admin's privilege: a PRIVATE persona's avatar is its owner's.
export class AvatarsService implements AvatarClaims {
  constructor(private readonly mongo: Pick<AppMongo, "as" | "db">) {}

  // Remembers that `ownerId` uploaded `key`.
  async record(ownerId: string, key: string) {
    await this.mongo.as(ownerId).db.personaAvatars.create({
      _id: key,
      ownerId,
    });
  }

  // How many files `ownerId` uploaded (the quota's count).
  count(ownerId: string) {
    return this.mongo.db.personaAvatars.count({ ownerId });
  }

  async uploadedBy(viewerId: string, key: string) {
    const claim = await this.mongo.db.personaAvatars.findById(key);
    return claim?.ownerId === viewerId;
  }

  // The read right of `viewerId` on `key`.
  async mayRead(viewerId: string, key: string) {
    if (await this.uploadedBy(viewerId, key)) return true;
    const invited = await this.invitedInGroupsOf(viewerId);
    return this.mongo.db.personas.exists(
      {
        // Two conditions, each an `$or`: the file is one of the persona's
        // (avatar, cover, chat background), and the viewer reads that persona.
        $and: [
          {
            $or: [
              { avatarKey: key },
              { coverKey: key },
              { chatBackgroundKey: key },
            ],
          },
          {
            $or: [
              { ownerId: viewerId },
              { visibility: "team" },
              // A persona invited into a group the viewer is in.
              { _id: { $in: invited } },
            ],
          },
        ],
      },
      { withDeleted: true },
    );
  }

  // The personas invited into the groups the viewer belongs to: a member of
  // the group reads their avatar.
  private async invitedInGroupsOf(viewerId: string) {
    const groups = await this.mongo.db.groups.findMany({
      filter: { "members.memberId": viewerId, "personas.0": { $exists: true } },
      limit: 200,
    });
    // ... and into the channels of the Cercles the viewer belongs to.
    const cercles = await this.mongo.db.cercles.findMany({
      filter: { "members.memberId": viewerId },
      limit: 200,
    });
    const channels = cercles.length
      ? await this.mongo.db.cercleChannels.findMany({
          filter: {
            cercleId: { $in: cercles.map((c) => c._id) },
            "personas.0": { $exists: true },
          },
          limit: 500,
        })
      : [];
    return [...groups, ...channels]
      .flatMap((g) => g.personas.map((p) => p.personaId))
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
  }
}
