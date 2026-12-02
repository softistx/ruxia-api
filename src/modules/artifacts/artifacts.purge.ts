import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";

// The system's removal of artifacts, for the conversations purge job (no
// viewer, across owners, no content read).
export class ArtifactsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes the artifacts of a purged conversation.
  // `before` keeps what was created after that instant.
  async ofConversation(conversationId: ObjectId, before?: Date) {
    await this.mongo.db.artifacts.raw.deleteMany(
      before === undefined
        ? { conversationId }
        : { conversationId, createdAt: { $lte: before } },
    );
  }
}
