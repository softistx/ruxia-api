import type { MediaBucket } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";
import type { ArtifactsPurge } from "../artifacts";
import type { AttachmentsPurge } from "../attachments";
import { exportPlace } from "./conversations.media";

// What the services need of the erasure: a conversation's content goes for
// good, the conversation itself stays. `ConversationEraser` implements it.
export interface ConversationErasure {
  erase(conversationId: ObjectId): Promise<void>;
}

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

  async erase(conversationId: ObjectId) {
    const exports = this.mongo.db.conversationExports.raw;
    for (const file of await exports.find({ conversationId }).toArray()) {
      await this.media.delete(exportPlace(file.key));
    }
    await exports.deleteMany({ conversationId });
    await this.attachments.ofConversation(conversationId);
    await this.artifacts.ofConversation(conversationId);
    await this.mongo.db.proposedActions.raw.deleteMany({ conversationId });
    await this.mongo.db.messages.raw.deleteMany({ conversationId });
  }
}
