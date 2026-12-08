import type { MediaBucket } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { ArtifactsPurge } from "../artifacts";
import type { AttachmentsPurge } from "../attachments";
import { exportPlace } from "./conversations.media";

// What a conversation held at an instant: the ids of what an erasure may
// delete. An export is its id and file key, so a record replaced since by a
// newer file is not the one that was read.
export interface ConversationSnapshot {
  exports: { _id: ObjectId; key: string }[];
  attachments: ObjectId[];
  artifacts: ObjectId[];
  proposedActions: ObjectId[];
  messages: ObjectId[];
}

// What the services need of the erasure: a conversation's content goes for
// good, the conversation itself stays. `ConversationEraser` implements it.
// `erase` with a snapshot deletes exactly what the snapshot names; without
// one, everything the conversation holds.
export interface ConversationErasure {
  snapshot(conversationId: ObjectId): Promise<ConversationSnapshot>;
  erase(conversationId: ObjectId, only?: ConversationSnapshot): Promise<void>;
}

const idsOf = (docs: { _id: ObjectId }[]) => docs.map((doc) => doc._id);

// Deletes everything a conversation holds, for good: its exports (the files
// and their records), attachments (files and records), artifacts, proposed
// actions and messages (every branch). The conversation's own document is
// left to the caller: the purge deletes it last, a companion's reset keeps it
// and starts it afresh. It is the one place that knows what a conversation
// holds, so the purge and the reset never drift apart. It reads and deletes
// raw, by conversation id: the callers have already proved the conversation
// is the member's (the reset) or is long deleted (the purge).
export class ConversationEraser implements ConversationErasure {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly media: Pick<MediaBucket, "delete">,
    private readonly attachments: Pick<AttachmentsPurge, "ofConversation">,
    private readonly artifacts: Pick<ArtifactsPurge, "ofConversation">,
  ) {}

  // The ids of what the conversation holds now. The reset reads it before its
  // own write and erases only that: a send committing after the write is
  // never in it, whatever its timestamps say.
  async snapshot(conversationId: ObjectId): Promise<ConversationSnapshot> {
    const { db } = this.mongo;
    const only = { projection: { _id: 1 } };
    const [exports, attachments, artifacts, proposedActions, messages] =
      await Promise.all([
        db.conversationExports.raw
          .find({ conversationId }, { projection: { _id: 1, key: 1 } })
          .toArray(),
        db.attachments.raw.find({ conversationId }, only).toArray(),
        db.artifacts.raw.find({ conversationId }, only).toArray(),
        db.proposedActions.raw.find({ conversationId }, only).toArray(),
        db.messages.raw.find({ conversationId }, only).toArray(),
      ]);
    return {
      exports: exports.map(({ _id, key }) => ({ _id, key })),
      attachments: idsOf(attachments),
      artifacts: idsOf(artifacts),
      proposedActions: idsOf(proposedActions),
      messages: idsOf(messages),
    };
  }

  async erase(conversationId: ObjectId, only?: ConversationSnapshot) {
    const exports = this.mongo.db.conversationExports.raw;
    const files =
      only === undefined
        ? await exports.find({ conversationId }).toArray()
        : only.exports;
    const named =
      only === undefined
        ? { conversationId }
        : { $or: files.map(({ _id, key }) => ({ _id, key })) };
    if (only === undefined || files.length > 0) {
      for (const file of files) await this.media.delete(exportPlace(file.key));
      await exports.deleteMany({ conversationId, ...named });
    }
    await this.attachments.ofConversation(conversationId, only?.attachments);
    await this.artifacts.ofConversation(conversationId, only?.artifacts);
    await this.mongo.db.proposedActions.raw.deleteMany(
      only === undefined
        ? { conversationId }
        : { conversationId, _id: { $in: only.proposedActions } },
    );
    await this.mongo.db.messages.raw.deleteMany(
      only === undefined
        ? { conversationId }
        : { conversationId, _id: { $in: only.messages } },
    );
  }
}
