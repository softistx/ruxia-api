import type { MediaBucket } from "@softistx/alxia-media";
import type { AppMongo } from "../../../config/db";
import { avatarPlaces } from "../personas.media";

const PAGE = 200;

// The system's removal of the avatar files nothing carries, for the daily
// purge (no viewer, across members, no content read): an upload whose batch was
// cancelled, a picture taken off a gallery, a replaced avatar.
export class AvatarsSweep {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly media: Pick<MediaBucket, "delete">,
    private readonly log: (message: string) => void,
  ) {}

  // Whether anything still shows `key`: a persona (deleted ones too, as for
  // `mayRead`), a conversation's snapshot of its persona, or a member's avatar.
  private async referenced(key: string) {
    const db = this.mongo.db;
    if (
      await db.personas.exists(
        {
          $or: [
            { avatarKey: key },
            { coverKey: key },
            { chatBackgroundKey: key },
            { "gallery.key": key },
          ],
        },
        { withDeleted: true },
      )
    ) {
      return true;
    }
    if (
      await db.conversations.exists(
        { "personaSnapshot.avatarKey": key },
        { withDeleted: true },
      )
    ) {
      return true;
    }
    return db.members.exists({ avatarKey: key });
  }

  // Removes the uploads created before `before` that nothing carries. The
  // claim is taken first, by a conditional delete, and checked again after it:
  // a persona that linked the key in between gets its claim back. Only then
  // the files (one that cannot be removed is logged and left: nothing reads
  // it). A referenced upload is never touched. Accepted: a link write that passed
  // its own check before the claim and lands after the second check (a window
  // of milliseconds, on a key over a day old), and a crash between the claim
  // and the file removals (files left, never a record without its file). Returns how many were removed.
  async sweepUnlinked(before: Date) {
    const raw = this.mongo.db.personaAvatars.raw;
    let removed = 0;
    let after = "";
    for (;;) {
      const page = await raw
        .find({ createdAt: { $lt: before }, _id: { $gt: after } })
        .sort({ _id: 1 })
        .limit(PAGE)
        .toArray();
      for (const claim of page) {
        const key = claim._id;
        if (await this.referenced(key)) continue;
        const taken = await raw.deleteOne({
          _id: key,
          createdAt: { $lt: before },
        });
        if (taken.deletedCount !== 1) continue;
        if (await this.referenced(key)) {
          await raw.insertOne(claim);
          continue;
        }
        removed += 1;
        for (const place of avatarPlaces(key)) {
          try {
            await this.media.delete(place);
          } catch (error) {
            this.log(
              `avatar file not removed: ${(error as Error).name} ${place.key}`,
            );
          }
        }
      }
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) return removed;
      after = last._id;
    }
  }
}
