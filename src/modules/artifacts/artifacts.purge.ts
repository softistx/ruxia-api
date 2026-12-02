import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";

// The system's removal of artifacts, for the conversations purge job (no
// viewer, across owners, no content read).
export class ArtifactsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes the artifacts of a purged conversation.
  async ofConversation(conversationId: ObjectId) {
    await this.mongo.db.artifacts.raw.deleteMany({ conversationId });
  }
}
