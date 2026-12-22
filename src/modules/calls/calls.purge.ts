import type { AppMongo } from "../../config/db";

// The system's removal of a member's calls, for the account deletion (no
// viewer, raw by member id, no content read: a call holds ids, a kind and
// times). Both sides go: a call is a record of the two parties, and the
// other party's history loses it with the account.
export class CallsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes every call the member rang or was rung by and takes them out of
  // the group calls; answers how many 1:1 calls went.
  async ofMember(memberId: string): Promise<number> {
    const done = await this.mongo.db.calls.raw.deleteMany({
      $or: [{ callerId: memberId }, { calleeId: memberId }],
    });
    await this.mongo.db.callRooms.raw.updateMany(
      { "attendees.memberId": memberId },
      {
        $pull: {
          present: memberId,
          removedIds: memberId,
          attendees: { memberId },
        },
        $unset: { [`seen.${memberId}`]: "" },
      },
    );
    await this.mongo.db.callRooms.raw.updateMany(
      { sharerId: memberId },
      { $unset: { sharerId: "", sharingSince: "" } },
    );
    return done.deletedCount;
  }
}
