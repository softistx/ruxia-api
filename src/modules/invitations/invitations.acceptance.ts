import { randomBytes } from "node:crypto";
import type { Auth } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { ClavixUser, ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import { fail, invalid } from "../../shared/errors";
import { authCall } from "../accounts";
import type { MemberProfiler, MemberRenamer } from "../members";
import { alreadyMember, emailMismatch } from "./invitations.errors";
import { sameEmail } from "./invitations.utils";

// What an acceptance reads and writes.
export interface Acceptance {
  mongo: AppMongo;
  auth: Pick<Auth, "accounts" | "roles">;
  clavixUsers: ClavixUsers;
  rename: MemberRenamer;
  // Makes the inviter and the invitee friends.
  befriend: (inviterId: string, memberId: string) => Promise<void>;
  // The profile Clavix keeps, stored once the member exists (optional).
  profile?: MemberProfiler | undefined;
}

type Account = Parameters<Auth["accounts"]["user"]["update"]>[0];

// One acceptance (the service serialises them by `sub`). Only a refusal of the
// acceptance itself removes the account, and only one this call made (its role
// goes with it): once the acceptance ran, the member is recorded and the
// account stays.
export async function acceptOnce(
  deps: Acceptance,
  viewer: Viewer,
  token: string,
  rawName?: string | null,
): Promise<Viewer> {
  // A member who sends the token again (a retry after the answer was lost) is
  // told so, not that the used token is invalid.
  const member = await deps.mongo.db.members.count({
    _id: viewer.id,
    movedTo: { $exists: false },
  });
  if (member > 0) throw alreadyMember();
  const { email, name, preview, known } = await verified(
    deps,
    viewer,
    token,
    rawName,
  );
  const { account, resuming } = await eligible(deps, viewer, email, preview);
  let inviter: string | null = null;
  try {
    const accepted = await authCall(() =>
      deps.auth.accounts.invitations.accept({
        code: token,
        password: randomBytes(32).toString("base64url"),
      }),
    );
    if (accepted.status === "signIn") throw alreadyMember();
    inviter = accepted.invitation.invitedBy;
  } catch (error) {
    if (!resuming) await discard(deps, account.id);
    throw error;
  }
  const saved = await saveName(deps, account, name, preview);
  await saveProfile(deps, viewer.id, known, saved);
  await befriendInviter(deps, inviter, account.id);
  return {
    ...viewer,
    email,
    name: saved,
    emailVerified: true,
    role: await deps.auth.roles.roleOf(account.id),
  };
}

// The invitation of the token and the name to keep, once Clavix says the
// viewer's verified address is the invitation's.
async function verified(
  deps: Acceptance,
  viewer: Viewer,
  token: string,
  rawName?: string | null,
) {
  const preview = await authCall(() =>
    deps.auth.accounts.invitations.preview(token),
  );
  const known = await deps.clavixUsers.user(viewer.id);
  if (known === null) {
    throw fail("auth.errors.unauthenticated", { status: 401 });
  }
  if (!known.emailVerified || !sameEmail(known.email, preview.email)) {
    throw emailMismatch();
  }
  const name = (rawName ?? known.name ?? preview.name).trim();
  if (name === "") {
    throw invalid([{ path: "name", code: "validation.errors.required" }]);
  }
  return { email: preview.email, name, preview: preview.name, known };
}

// The account of this `sub` (a password nobody knows: the janus acceptance
// needs one for a new account, and sign-in is Clavix's). One that exists with
// the invitation's address, and has no member document (checked by the caller),
// is the leftover of an acceptance that stopped half-way: it is resumed,
// whatever role it holds. Any other account of the `sub` or of the address is
// `already-member`.
async function eligible(
  deps: Acceptance,
  viewer: Viewer,
  email: string,
  name: string,
) {
  const accounts = deps.auth.accounts;
  const existing = await accounts.findUser(viewer.id);
  if (existing) {
    if (!sameEmail(existing.email, email)) throw alreadyMember();
    return { account: existing, resuming: true };
  }
  if (await accounts.user.findByEmail(email)) throw alreadyMember();
  const account = await authCall(() =>
    accounts.user.create({ email, name }, { id: viewer.id }),
  );
  return { account, resuming: false };
}

// The name is best-effort and idempotent: a failure is logged and the member
// keeps the invitation's name until it is changed.
async function saveName(
  deps: Acceptance,
  account: Account,
  name: string,
  fallback: string,
) {
  try {
    const user = await authCall(() =>
      deps.auth.accounts.user.update(account, { name }),
    );
    await deps.rename(user.id, name);
    return name;
  } catch (error) {
    console.error("invitation accepted, name not saved", error);
    return fallback;
  }
}

// Removes an account this call made: janus deletes its role tuples with it.
async function discard(deps: Acceptance, id: string) {
  try {
    const users = deps.auth.accounts.user;
    await users.delete(await users.get(id));
  } catch (error) {
    console.error("invitation: the account made was not removed", error);
  }
}

// The invitee and the member who invited them are friends from the start. The
// invitation is accepted already, so a failure is logged, never thrown.
async function befriendInviter(
  deps: Acceptance,
  inviter: string | null,
  memberId: string,
) {
  if (inviter === null) return;
  try {
    await deps.befriend(inviter, memberId);
  } catch (error) {
    console.error("invitation accepted, friendship not made", error);
  }
}

// The profile Clavix keeps beside the name the member chose: best-effort, a
// failure is logged and the webhook brings it later.
async function saveProfile(
  deps: Acceptance,
  sub: string,
  known: ClavixUser,
  name: string,
) {
  try {
    await deps.profile?.(sub, { ...known, name });
  } catch (error) {
    console.error("invitation accepted, profile not saved", error);
  }
}
