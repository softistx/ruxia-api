import type { AppMongo } from "../../config/db";

// The system's removal of a member's calls, for the account deletion (no
// viewer, raw by member id, no content read: a call holds ids, a kind and
// times). Both sides go: a call is a record of the two parties, and the
// other party's history loses it with the account.
export class CallsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes every call the member rang or was rung by; answers how many.
  async ofMember(memberId: string): Promise<number> {
    const done = await this.mongo.db.calls.raw.deleteMany({
      $or: [{ callerId: memberId }, { calleeId: memberId }],
    });
    return done.deletedCount;
  }
}
