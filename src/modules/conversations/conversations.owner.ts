import { isObjectIdString } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "../../config/db";

// Who a conversation belongs to, the run being written in it and the message
// its branch ends at: a system read by id (no content), for the voice agent's
// brain, which acts as the owner. Undefined for an unknown id, a deleted conversation or one being
// purged.
export type ConversationOwner = (conversationId: string) => Promise<
  | {
      ownerId: string;
      activeRunId: string | null;
      activeLeafId: string | null;
    }
  | undefined
>;

export const conversationOwnerOf =
  (mongo: Pick<AppMongo, "db">): ConversationOwner =>
  async (conversationId) => {
    if (!isObjectIdString(conversationId)) return undefined;
    const found = await mongo.db.conversations.raw.findOne(
      {
        _id: new ObjectId(conversationId),
        deletedAt: null,
        purgingAt: null,
      },
      { projection: { ownerId: 1, activeRunId: 1, activeLeafId: 1 } },
    );
    if (found === null) return undefined;
    return {
      ownerId: found.ownerId,
      activeRunId: found.activeRunId ?? null,
      activeLeafId: found.activeLeafId ? String(found.activeLeafId) : null,
    };
  };
