import type { AppMongo } from "../../config/db";
import type { BrainSessions } from "./voice.brain.service";

// The brain's session check over the stored voice sessions: the room's record
// while it has not expired.
export const brainSessionsOf =
  (mongo: Pick<AppMongo, "db">, now: () => Date): BrainSessions =>
  async (room) => {
    const found = await mongo.db.voiceSessions.findFirst({
      room,
      expiresAt: { $gt: now() },
    });
    if (found === null || found === undefined) return undefined;
    return { conversationId: found.conversationId, ownerId: found.ownerId };
  };
