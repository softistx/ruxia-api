import type { AppMongo } from "../../config/db";
import type { CallSummaryPosts } from "../social/services/call-summary-posts.service";
import { assistantUnset } from "./calls.assistant.utils";

// The system's removal of a member's calls, for the account deletion (no
// viewer, raw by member id, no content read: a call holds ids, a kind and
// times). Both sides go: a call is a record of the two parties, and the
// other party's history loses it with the account.
export class CallsPurge {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly posts: Pick<CallSummaryPosts, "forget" | "unsummarize">,
  ) {}

  // Deletes every call the member rang or was rung by, what was transcribed of
  // those calls and of what the member said elsewhere, their summary messages
  // (a group call's only loses its AI text, which may quote them), and takes
  // them out of the group calls; answers how many 1:1 calls went.
  async ofMember(memberId: string): Promise<number> {
    const mine = { $or: [{ callerId: memberId }, { calleeId: memberId }] };
    const callIds = (await this.mongo.db.calls.raw.distinct("_id", mine)).map(
      String,
    );
    const spokenIn = await this.mongo.db.callTranscripts.raw.distinct(
      "callId",
      { speakerId: memberId, callType: "ROOM" },
    );
    // Before the calls and the transcripts: a purge cut short is run again
    // from the same calls.
    await this.posts.forget(callIds);
    await this.posts.unsummarize(spokenIn.map(String));
    await this.mongo.db.callTranscripts.raw.deleteMany({
      $or: [{ callId: { $in: callIds } }, { speakerId: memberId }],
    });
    await this.mongo.db.callAssistantTurns.raw.deleteMany({
      $or: [
        { callId: { $in: callIds } },
        { speakerId: memberId },
        { inviterId: memberId },
      ],
    });
    await this.mongo.db.callRooms.raw.updateMany(
      { assistantBy: memberId },
      { $unset: assistantUnset },
    );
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
