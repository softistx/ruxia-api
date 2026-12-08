import { isSuperAdmin } from "../../../auth/access";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { unreadFilter } from "../conversations.list.utils";
import type { ConversationsService } from "./conversations.service";

// The member's own marks on their conversations, for one request: the read
// mark and the pin. A conversation is its owner's alone (`find` answers
// `not-found` for another member's, the admin's included), so a mark is never
// seen or changed by anybody else. The writes are raw `$set`/`$max` on
// `ownerId`: a mark is not a content change, so the version and `updatedAt`
// stay, and a concurrent run or edit never conflicts with it.
export class MarksService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: Pick<ConversationsService, "find">,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("marks: an operation needs a viewer");
    return this.viewer.id;
  }

  private get collection() {
    return this.mongo.as(this.actor).db.conversations;
  }

  // Reads the conversation up to now. The mark only moves forward.
  async markRead(id: string) {
    const found = await this.conversations.find(id);
    await this.collection.raw.updateOne(
      { _id: found._id, ownerId: this.actor },
      { $max: { lastReadAt: this.now() } },
    );
    return this.conversations.find(id);
  }

  // Pins or unpins the conversation (idempotent).
  async setPinned(id: string, pinned: boolean) {
    const found = await this.conversations.find(id);
    await this.collection.raw.updateOne(
      { _id: found._id, ownerId: this.actor },
      { $set: { pinned } },
    );
    return this.conversations.find(id);
  }

  // How many live, listed conversations hold an answer the member has not
  // read: the shell's badge.
  unreadCount() {
    return this.collection.raw.countDocuments({
      ownerId: this.actor,
      deletedAt: null,
      activeLeafId: { $ne: null },
      companion: isSuperAdmin(this.viewer) ? { $ne: "retired" } : null,
      ...unreadFilter,
    });
  }
}
