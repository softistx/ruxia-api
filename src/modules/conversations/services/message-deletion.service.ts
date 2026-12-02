import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { RestoreWindow } from "../../../shared/retention";
import { subtreeIds } from "../conversations.branches.utils";
import {
  messageNotFound,
  messageRestoreExpired,
  parentDeleted,
  runInProgress,
} from "../conversations.errors";
import {
  deleteMessagesWrite,
  moveLeafWrite,
  putLeafBackWrite,
  restoreMessagesWrite,
} from "../conversations.writes.utils";
import type { ConversationsService } from "./conversations.service";
import type { IdleService } from "./idle.service";
import type { MessagesService } from "./messages.service";

// Deleting and restoring one of the member's messages, for one request. A
// delete is soft and takes the message with everything that follows it (its
// branch), so no message is left under a missing parent; it is refused while
// an answer is being written. A restore within the purge delay brings back
// exactly what that delete took.
export class MessageDeletionService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly conversations: Pick<ConversationsService, "find">,
    private readonly messages: Pick<MessagesService, "find" | "tree">,
    private readonly idle: Pick<IdleService, "require">,
    private readonly viewer: Viewer | null,
    private readonly now: () => Date,
    private readonly restoreWindowMs: RestoreWindow,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("deletion: an operation needs a viewer");
    return this.viewer.id;
  }

  private get collection() {
    return this.mongo.as(this.actor).db.messages;
  }

  // Soft-deletes the message and what follows it. When the branch shown ran
  // through it, the shown leaf moves to the message's parent (the write is
  // conditional on no run being active, and comes first).
  async delete(id: string) {
    const message = await this.messages.find(id);
    const conversation = await this.conversations.find(
      String(message.conversationId),
    );
    await this.idle.require(conversation);
    const tree = await this.messages.tree(conversation);
    const ids = subtreeIds(tree, String(message._id));
    const leaf = conversation.activeLeafId;
    const wasShown = leaf !== null && ids.includes(String(leaf));
    const at = this.now();
    const moved = moveLeafWrite({
      conversationId: conversation._id,
      leafId: wasShown ? message.parentId : leaf,
      actor: this.actor,
      at,
    });
    const objectIds = tree
      .filter((node) => ids.includes(String(node._id)))
      .map((node) => node._id);
    const write = deleteMessagesWrite({
      ids: objectIds,
      conversationId: conversation._id,
      rootId: message._id,
      actor: this.actor,
      at,
    });
    // The leaf, the branch and the leaf to restore go together or not at all.
    await this.mongo.as(this.actor).transaction(async (tx) => {
      const options = tx.session === undefined ? {} : { session: tx.session };
      const done = await tx.db.conversations.raw.updateOne(
        moved.filter,
        moved.update,
        options,
      );
      if (done.matchedCount === 0) throw runInProgress();
      await tx.db.messages.raw.updateMany(write.filter, write.update, options);
      if (wasShown) {
        await tx.db.messages.raw.updateOne(
          { _id: message._id, ownerId: this.actor },
          { $set: { restoreLeafId: leaf } },
          options,
        );
      }
    });
    return this.deleted(id);
  }

  // Brings back the deleted message and what went with it, within the purge
  // delay of its deletion (a live one is returned as it is). Refused while its
  // parent is still deleted (restore that one first) and while an answer is
  // being written.
  async restore(id: string) {
    const found = await this.deleted(id);
    if (found.deletedAt === null) return found;
    const conversation = await this.conversations.find(
      String(found.conversationId),
    );
    await this.idle.require(conversation);
    if (found.parentId !== null && !(await this.live(found.parentId))) {
      throw parentDeleted();
    }
    const since = this.now().getTime() - (await this.restoreWindowMs());
    if (found.deletedAt.getTime() < since) throw messageRestoreExpired();
    const at = this.now();
    const write = restoreMessagesWrite({
      rootId: found.deletedRootId ?? found._id,
      conversationId: conversation._id,
      actor: this.actor,
      at,
    });
    const back =
      found.restoreLeafId === null
        ? null
        : putLeafBackWrite({
            conversationId: conversation._id,
            from: found.parentId,
            leafId: found.restoreLeafId,
            actor: this.actor,
            at,
          });
    // The branch and the shown leaf come back together or not at all.
    await this.mongo.as(this.actor).transaction(async (tx) => {
      const options = tx.session === undefined ? {} : { session: tx.session };
      await tx.db.messages.raw.updateMany(write.filter, write.update, options);
      if (back !== null) {
        await tx.db.conversations.raw.updateOne(
          back.filter,
          back.update,
          options,
        );
      }
    });
    return this.deleted(id);
  }

  // Whether a message of the viewer's is live.
  private async live(id: ObjectId) {
    return this.collection.exists({ _id: id, ownerId: this.actor });
  }

  // One of the viewer's messages in a live conversation, deleted or not;
  // `message-not-found` otherwise.
  private async deleted(id: string) {
    const found = isObjectIdString(id)
      ? await this.collection.findFirst(
          { _id: id, ownerId: this.actor },
          { withDeleted: true },
        )
      : undefined;
    const live =
      found !== undefined &&
      (await this.mongo.as(this.actor).db.conversations.exists({
        _id: found.conversationId,
        ownerId: this.actor,
      }));
    if (found === undefined || !live) throw messageNotFound();
    return found;
  }
}
