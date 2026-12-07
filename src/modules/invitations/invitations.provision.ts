import type { Auth, Joined } from "../../auth/auth";
import type { ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import { authCall } from "../accounts";
import { discard } from "./invitations.acceptance";
import { sameEmail, serialBySub } from "./invitations.utils";

// What a provisioning reads and writes.
export interface Provisioning {
  mongo: Pick<AppMongo, "db">;
  auth: Pick<Auth, "accounts" | "roles">;
  clavixUsers: ClavixUsers;
  // Records the member (`memberJoiner`), idempotent on the account's id.
  joined: (joined: Joined) => Promise<void>;
  warn: (message: string) => void;
  now: () => Date;
  // How long a refusal is remembered, so a user who cannot be provisioned does
  // not cost a Clavix read on every request (60 s by default).
  refusalMs?: number;
}

// The just-in-time provisioning of the tenant's users (docs/clavix.md): access
// to ruxia is managed by the Clavix tenant, so a user who presents a valid
// access token and has no account here gets one on the first request, as an
// ordinary `member` (never an administrator), with the member document an
// accepted invitation records. Answers whether the account is now provisioned:
// false for a user who is not (an unverified address, a user Clavix does not
// know, an address held by another account), who stays signed in as a member
// of nothing.
//
// One run per `sub` at a time, on the queue the invitation acceptance uses,
// and idempotent: a retry, a second request, or an account left half-made
// (no role, no member document) is completed, never doubled. A Clavix that
// cannot answer rejects (the caller keeps the viewer as it was).
export function createProvisioner(deps: Provisioning) {
  const refusalMs = deps.refusalMs ?? 60_000;
  const refused = new Map<string, number>();
  const remembered = (sub: string) => {
    const until = refused.get(sub);
    if (until === undefined) return false;
    if (until > deps.now().getTime()) return true;
    refused.delete(sub);
    return false;
  };
  return async (sub: string): Promise<boolean> => {
    if (remembered(sub)) return false;
    const done = await serialBySub(sub, () => provisionOnce(deps, sub));
    if (!done) refused.set(sub, deps.now().getTime() + refusalMs);
    return done;
  };
}

async function provisionOnce(deps: Provisioning, sub: string) {
  const { accounts, roles } = deps.auth;
  const known = await deps.clavixUsers.user(sub);
  if (known === null || !known.emailVerified) return false;
  const email = known.email.trim();
  const name = (known.name ?? "").trim() || email.split("@")[0] || email;
  const locale = known.locale?.toLowerCase().startsWith("en") ? "en" : "fr";

  let account = await accounts.findUser(sub);
  let made = false;
  if (account) {
    if (!sameEmail(account.email, email) || account.active === false) {
      deps.warn(`provisioning: account ${sub} does not match its Clavix user`);
      return false;
    }
    // Holding a role (made by a run that went first): it stands, untouched.
    if ((await roles.rolesOf(account.id)).length > 0) return true;
    // Recorded as a member with no role (a disabled one, say): nothing is
    // given back.
    if ((await deps.mongo.db.members.count({ _id: account.id })) > 0) {
      return false;
    }
  } else {
    if (await accounts.user.findByEmail(email)) {
      deps.warn(
        `provisioning: the address of Clavix user ${sub} belongs to another account; no member made`,
      );
      return false;
    }
    try {
      account = await authCall(() =>
        accounts.user.create(
          { email, name: name.slice(0, 200), locale },
          { id: sub },
        ),
      );
      made = true;
    } catch (error) {
      // Another instance made it first: complete it.
      account = await accounts.findUser(sub);
      if (!account) throw error;
    }
  }
  try {
    await roles.setRole(account.id, "member");
    await deps.joined({ userId: account.id, email, name, locale });
  } catch (error) {
    if (made) await discard(deps, account.id);
    throw error;
  }
  return true;
}
