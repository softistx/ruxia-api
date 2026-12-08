import type { MediaBucket } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { ArtifactsPurge } from "../artifacts";
import type { AttachmentsPurge } from "../attachments";
import { exportPlace } from "./conversations.media";

// Deletes everything a conversation holds, for good: its exports (the files
// and their records), attachments (files and records), artifacts, proposed
// actions and messages (every branch). The conversation's own document is
// left to the caller: the purge deletes it last. It is the one place that
// knows what a conversation holds. It reads and deletes raw, by conversation
// id: the caller has already proved the conversation is long deleted.
export class ConversationEraser {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly media: Pick<MediaBucket, "delete">,
    private readonly attachments: Pick<AttachmentsPurge, "ofConversation">,
    private readonly artifacts: Pick<ArtifactsPurge, "ofConversation">,
  ) {}

  async erase(conversationId: ObjectId) {
    const { db } = this.mongo;
    const files = await db.conversationExports.raw
      .find({ conversationId })
      .toArray();
    for (const file of files) await this.media.delete(exportPlace(file.key));
    await db.conversationExports.raw.deleteMany({ conversationId });
    await this.attachments.ofConversation(conversationId);
    await this.artifacts.ofConversation(conversationId);
    await db.proposedActions.raw.deleteMany({ conversationId });
    await db.messages.raw.deleteMany({ conversationId });
  }
}
