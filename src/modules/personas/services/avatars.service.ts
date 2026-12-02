import type { AppMongo } from "../../../config/db";
import type { AvatarClaims, AvatarMaturity } from "../personas.integrity";

// The avatar files of the personas, for the media routes (`personas.media.ts`):
// who uploaded a key, and who may read it. A key is read by its uploader, by
// the owner of a persona that carries it, and by anyone for a TEAM persona
// that carries it, deleted or not, a mature one only for a viewer who may open mature personas (a conversation keeps showing the avatar).
// Never an admin's privilege: a PRIVATE persona's avatar is its owner's.
export class AvatarsService implements AvatarClaims {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly maturity: AvatarMaturity,
  ) {}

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
  // A mature persona's files (its owner's and uploader's included) are served
  // only once the viewer confirmed being 18 or older, the team allows them and
  // the request is not "mode Play".
  async mayRead(viewerId: string, key: string, play: boolean) {
    const matureOpen =
      !play &&
      (await this.maturity.allowed()) &&
      (await this.maturity.confirmedBy(viewerId));
    if (!matureOpen && (await this.carriedByMature(key))) return false;
    if (await this.uploadedBy(viewerId, key)) return true;
    return this.mongo.db.personas.exists(
      {
        // Two conditions, each an `$or`: the file is one of the persona's
        // (avatar, cover, chat background, gallery picture), and the viewer
        // reads that persona.
        $and: [
          {
            $or: [
              { avatarKey: key },
              { coverKey: key },
              { chatBackgroundKey: key },
              { "gallery.key": key },
            ],
          },
          {
            $or: [
              { ownerId: viewerId },
              // A mature TEAM persona's files follow the persona's own gate.
              {
                visibility: "team",
                ...(!matureOpen && { mature: { $ne: true } }),
              },
            ],
          },
        ],
      },
      { withDeleted: true },
    );
  }

  // Whether a mature persona carries the file (deleted or not).
  private carriedByMature(key: string) {
    return this.mongo.db.personas.exists(
      {
        mature: true,
        $or: [
          { avatarKey: key },
          { coverKey: key },
          { chatBackgroundKey: key },
          { "gallery.key": key },
        ],
      },
      { withDeleted: true },
    );
  }
}
