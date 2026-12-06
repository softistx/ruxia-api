import type { Joined } from "../../auth/auth";
import type { AppMongo } from "../../config/db";
import { type ClavixProfile, profilePatch } from "./members.utils";

// What `createAuth` calls once an invitation made an account: records the
// member, keyed by the account's id. Idempotent (an upsert on the id), since
// janus may run the callback again. The member is its own creator.
export function memberJoiner(mongo: Pick<AppMongo, "as">) {
  return async (joined: Joined) => {
    await mongo.as(joined.userId).db.members.upsert(
      { _id: joined.userId },
      {
        name: joined.name,
        email: joined.email.toLowerCase(),
        locale: joined.locale,
      },
    );
  };
}

// The members' port for a name chosen after the member joined (an invitee
// names themselves on accepting): `invitations` takes it explicitly, so only
// this module writes `members`. The member is its own updater.
export type MemberRenamer = (userId: string, name: string) => Promise<void>;

export function memberRenamer(mongo: Pick<AppMongo, "as">): MemberRenamer {
  return async (userId, name) => {
    await mongo.as(userId).db.members.update(userId, { name });
  };
}

// The members' port for the profile Clavix keeps (name, given and family
// names, picture URL): written by the webhook and by an acceptance, so only
// this module writes `members`. Answers whether a live member took it (an
// unknown or re-keyed id changes nothing). The member is its own updater.
export type MemberProfiler = (
  userId: string,
  profile: ClavixProfile,
) => Promise<boolean>;

export function memberProfiler(mongo: Pick<AppMongo, "as">): MemberProfiler {
  return async (userId, profile) => {
    const members = mongo.as(userId).db.members;
    const found = await members.findFirst({
      _id: userId,
      movedTo: { $exists: false },
    });
    if (!found) return false;
    await members.update(userId, profilePatch(profile));
    return true;
  };
}
