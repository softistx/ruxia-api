import type { AppMongo } from "../../config/db";

// The system's removal of a member's calls, for the account deletion (no
// viewer, raw by member id, no content read: a call holds ids, a kind and
// times). Both sides go: a call is a record of the two parties, and the
// other party's history loses it with the account.
export class CallsPurge {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  // Deletes every call the member rang or was rung by, what was transcribed of
  // those calls and of what the member said elsewhere, and takes them out of
  // the group calls; answers how many 1:1 calls went.
  async ofMember(memberId: string): Promise<number> {
    const mine = { $or: [{ callerId: memberId }, { calleeId: memberId }] };
    const callIds = (await this.mongo.db.calls.raw.distinct("_id", mine)).map(
      String,
    );
    // Before the calls: a purge cut short is run again from the same calls.
    await this.mongo.db.callTranscripts.raw.deleteMany({
      $or: [{ callId: { $in: callIds } }, { speakerId: memberId }],
    });
    await this.mongo.db.callRooms.raw.updateMany(
      { [`captions.${memberId}`]: { $exists: true } },
      { $unset: { [`captions.${memberId}`]: "" } },
    );
    const done = await this.mongo.db.calls.raw.deleteMany(mine);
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
