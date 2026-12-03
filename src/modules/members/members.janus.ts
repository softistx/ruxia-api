import type { Db } from "mongodb";

// The id a member had in janus before 2026-12-20-clavix-subs moved it to its
// Clavix `sub`; null when the id did not change or the member is unknown. The
// janus account, its password and its role tuples keep that id.
export async function janusIdOfSub(db: Db, sub: string) {
  const member = await db
    .collection<{ _id: string; janusId?: string | null }>("members")
    .findOne({ _id: sub }, { projection: { janusId: 1 } });
  return member?.janusId ?? null;
}

// The id janus knows a member by.
export const janusIdOf = (member: { _id: string; janusId?: string | null }) =>
  member.janusId ?? member._id;
