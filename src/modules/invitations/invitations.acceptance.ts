import { randomBytes } from "node:crypto";
import type { Auth } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import { fail } from "../../shared/errors";
import { authCall } from "../accounts";
import { alreadyMember, emailMismatch } from "./invitations.errors";
import { sameEmail } from "./invitations.utils";

// What an acceptance reads and writes.
export interface Acceptance {
  mongo: AppMongo;
  auth: Pick<Auth, "accounts" | "roles">;
  clavixUsers: ClavixUsers;
  // Makes the inviter and the invitee friends.
  befriend: (inviterId: string, memberId: string) => Promise<void>;
}

// One acceptance (the service serialises them by `sub`). Only a refusal of the
// acceptance itself removes the account, and only one this call made (its role
// goes with it): once the acceptance ran, the member is recorded and the
// account stays.
export async function acceptOnce(
  deps: Acceptance,
  viewer: Viewer,
  token: string,
): Promise<Viewer> {
  // A member who sends the token again (a retry after the answer was lost) is
  // told so, not that the used token is invalid.
  const member = await deps.mongo.db.members.count({
    _id: viewer.id,
    movedTo: { $exists: false },
  });
  const joined = member > 0;
  // A member provisioned at their first sign-in may still hold a pending
  // invitation: it is accepted for them (see `pendingOfMember`).
  const known = joined
    ? await pendingOfMember(deps, viewer, token)
    : await verified(deps, viewer, token);
  const { email, name, preview } = known;
  const { account, resuming } = await eligible(deps, viewer, email, preview);
  let inviter: string | null = null;
  try {
    const accepted = await authCall(() =>
      deps.auth.accounts.invitations.accept({
        code: token,
        password: randomBytes(32).toString("base64url"),
      }),
    );
    if (accepted.status === "signIn" && !joined) throw alreadyMember();
    inviter = accepted.invitation.invitedBy;
  } catch (error) {
    if (!resuming) await discard(deps, account.id);
    throw error;
  }
  await befriendInviter(deps, inviter, account.id);
  return {
    ...viewer,
    email,
    name,
    emailVerified: true,
    role: await deps.auth.roles.roleOf(account.id),
  };
}

// What a member's acceptance reads: the same as a new invitee's, for an
// invitation still pending, addressed to the member's own verified address,
// and that cannot lower an administrator. Anything else is `already-member`
// (a retry, a spent or foreign token, a Clavix that cannot answer).
async function pendingOfMember(
  deps: Acceptance,
  viewer: Viewer,
  token: string,
) {
  try {
    const found = await verified(deps, viewer, token);
    const account = await deps.auth.accounts.findUser(viewer.id);
    if (!account || !sameEmail(account.email, found.email)) {
      throw alreadyMember();
    }
    if ((await deps.auth.roles.roleOf(account.id)) === "admin") {
      throw alreadyMember();
    }
    return found;
  } catch {
    throw alreadyMember();
  }
}

// The invitation of the token and the name to keep, once Clavix says the
// viewer's verified address is the invitation's.
async function verified(deps: Acceptance, viewer: Viewer, token: string) {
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
  // The name is Clavix's, read now and kept nowhere: the account holds the
  // invitation's own name, and every screen reads the live one.
  const name = (known.name ?? "").trim() || preview.name.trim();
  return { email: preview.email, name, preview: preview.name };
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

// Removes an account this call made: janus deletes its role tuples with it.
export async function discard(deps: Pick<Acceptance, "auth">, id: string) {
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
