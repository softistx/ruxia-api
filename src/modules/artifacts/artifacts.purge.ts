import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";

// The system's removal of artifacts, for the conversations purge job (no
// viewer, across owners, no content read).
export class ArtifactsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes the artifacts of a purged conversation.
  // `only` limits it to those ids: what was written since stays.
  async ofConversation(conversationId: ObjectId, only?: readonly ObjectId[]) {
    await this.mongo.db.artifacts.raw.deleteMany(
      only === undefined
        ? { conversationId }
        : { conversationId, _id: { $in: [...only] } },
    );
  }
}
