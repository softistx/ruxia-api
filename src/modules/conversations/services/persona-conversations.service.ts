import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";

// What deleting a persona does to its conversations (the personas module's
// `PersonaConversations` port): every conversation held with it, whoever owns
// it, is soft-deleted with it, so none is left listed without its persona. A
// conversation already deleted keeps its own deletion date. One raw write: a
// run still writing in one of them is released by the sweep, as for any other
// stale hold, and a restore within the purge delay brings it back.
export class PersonaConversationsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  async deleteOf(personaId: string): Promise<void> {
    if (!ObjectId.isValid(personaId)) return;
    if (!this.viewer) {
      throw new Error("conversations: an operation needs a viewer");
    }
    const at = this.now();
    await this.mongo.db.conversations.raw.updateMany(
      { personaId: new ObjectId(personaId), deletedAt: null },
      {
        $set: { deletedAt: at, updatedAt: at, updatedBy: this.viewer.id },
        $inc: { version: 1 },
      },
    );
  }
}
