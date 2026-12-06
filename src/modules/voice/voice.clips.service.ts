import type { MediaBucket } from "@softistx/alxia-media";
import type { AppMongo } from "../../config/db";
import { boundedBytes } from "../../shared/streams";
import { mayPlayOnce } from "../social/ephemeral.rules";
import { clipPlace } from "./voice.media";
import {
  CLAIM_TTL_MS,
  CLIP_MAX_BYTES,
  CLIP_TTL_MS,
  MAX_CLIPS,
} from "./voice.rules";

// The bucket calls a clip makes: reading it once and removing it.
export type ClipBucket = Pick<MediaBucket, "open" | "delete">;

// A clip that was read.
export type ClipAudio = { bytes: Uint8Array; type: string };

// The voice clips, for the media routes and `transcribe`, with no viewer (the
// caller gives the account's id): who may read a clip, the record of a new
// upload, and the read-and-remove of a clip. A clip is its uploader's alone,
// never an admin's.
export class VoiceClips {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly bucket: ClipBucket,
    private readonly warn: (message: string) => void,
    private readonly now: () => Date,
  ) {}

  // Whether `ownerId` uploaded the clip `key`.
  async mayRead(ownerId: string, key: string) {
    if (await this.mongo.db.voiceClips.exists({ key, ownerId })) return true;
    // A clip a direct message adopted is readable by the conversation's two
    // members.
    const clip = await this.mongo.db.voiceClips.findFirst({
      key,
      directConversationId: { $exists: true },
    });
    if (clip?.directConversationId === undefined) return false;
    const member = await this.mongo.db.directConversations.exists({
      _id: clip.directConversationId,
      memberIds: ownerId,
    });
    if (!member) return false;
    return this.mayPlay(ownerId, key);
  }

  // A view-once clip plays for its recipient only shortly after the open that
  // recorded their view; the sender and every other message are unaffected.
  private async mayPlay(memberId: string, key: string) {
    const message = await this.mongo.db.directMessages.findFirst({
      voiceKey: key,
      viewOnce: true,
    });
    if (!message || message.senderId === memberId) return true;
    return mayPlayOnce(message, memberId, this.now());
  }

  // Gives a read clip to a direct conversation: it stays, readable by its two
  // members, out of the sweeps and the quota.
  async adopt(ownerId: string, key: string, conversationId: string) {
    await this.mongo.db.voiceClips.raw.updateOne(
      { key, ownerId },
      {
        $set: { directConversationId: conversationId },
        $unset: { claimedAt: "" },
      },
    );
  }

  // How many clips `ownerId` holds.
  count(ownerId: string) {
    return this.mongo.db.voiceClips.count({
      ownerId,
      directConversationId: { $exists: false },
    });
  }

  // Remembers that `ownerId` uploaded a clip.
  record(ownerId: string, clip: { key: string; mime: string; bytes: number }) {
    return this.mongo.as(ownerId).db.voiceClips.create({ ownerId, ...clip });
  }

  // Removes the clips of `ownerId` older than the retention (record first, then
  // file; a file that cannot be removed is logged and left, nothing reads it).
  // Called before every upload (the quota's check) and after it.
  async sweep(ownerId: string) {
    const before = new Date(this.now().getTime() - CLIP_TTL_MS);
    const raw = this.mongo.db.voiceClips.raw;
    for (const clip of await raw
      .find({
        ownerId,
        createdAt: { $lt: before },
        directConversationId: { $exists: false },
      })
      .limit(MAX_CLIPS)
      .toArray()) {
      await this.forget(ownerId, clip.key);
    }
  }

  // Removes the clips of every member older than the retention, at most
  // `limit` of them; returns how many (the daily purge's batch).
  async sweepAll(limit: number) {
    const before = new Date(this.now().getTime() - CLIP_TTL_MS);
    const stale = await this.mongo.db.voiceClips.raw
      .find({
        createdAt: { $lt: before },
        directConversationId: { $exists: false },
      })
      .limit(limit)
      .toArray();
    for (const clip of stale) await this.forget(clip.ownerId, clip.key);
    return stale.length;
  }

  // Claims the clip for one reader: an atomic state transition (`claimedAt`
  // set only while it is unset or stale), so of two concurrent `transcribe`
  // calls exactly one gets it.
  private async claim(ownerId: string, key: string) {
    const now = this.now();
    const staleBefore = new Date(now.getTime() - CLAIM_TTL_MS);
    const claimed = await this.mongo.db.voiceClips.raw.findOneAndUpdate(
      {
        key,
        ownerId,
        $or: [
          { claimedAt: { $exists: false } },
          { claimedAt: { $lt: staleBefore } },
        ],
      },
      { $set: { claimedAt: now } },
    );
    return claimed ?? undefined;
  }

  // Gives a claimed clip back, kept for another try.
  async release(ownerId: string, key: string) {
    await this.mongo.db.voiceClips.raw.updateOne(
      { key, ownerId },
      { $unset: { claimedAt: "" } },
    );
  }

  // The bytes of the clip, claimed and read once into memory (at most
  // `CLIP_MAX_BYTES`), or undefined when it is not `ownerId`'s, is claimed by
  // another call, or its file is gone. A clip that was read stays claimed:
  // the caller `forget`s it or `release`s it.
  async read(ownerId: string, key: string): Promise<ClipAudio | undefined> {
    const clip = await this.claim(ownerId, key);
    if (clip === undefined) return undefined;
    try {
      const opened = await this.bucket.open(clipPlace(key));
      if (opened === undefined) {
        await this.release(ownerId, key).catch(() => undefined);
        return undefined;
      }
      const bytes = await boundedBytes(opened.stream, CLIP_MAX_BYTES);
      if (bytes === undefined) {
        await this.forget(ownerId, key);
        return undefined;
      }
      return { bytes, type: clip.mime };
    } catch (error) {
      await this.release(ownerId, key).catch(() => undefined);
      throw error;
    }
  }

  // Removes the clip: the record is claimed first, then the file.
  async forget(ownerId: string, key: string) {
    const claimed = await this.mongo.db.voiceClips.raw.deleteOne({
      key,
      ownerId,
    });
    if (claimed.deletedCount !== 1) return;
    try {
      await this.bucket.delete(clipPlace(key));
    } catch {
      this.warn("voice clip not removed, its file is left");
    }
  }
}
