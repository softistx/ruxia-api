import { JanusError } from "@softistx/janus";
import type { SuperAdmins } from "../src/auth/access";
import type { Auth } from "../src/auth/auth";
import { type ResolveViewer, viewerOf } from "../src/auth/viewer";
import { provisionalViewer } from "../src/config/clavix";

// Specs only: the viewer janus authenticates (the API itself reads Clavix's,
// src/config/clavix.ts): `Authorization: Bearer`, then
// `X-Session-Token`, then the session cookie, the first one present wins.
// ruxia-ui's BFF sends the bearer. A disabled account has no viewer, so a
// disabled member is signed out at its next request.
export function janusViewer(
  auth: Pick<Auth, "accounts" | "roles">,
  // Every spec account is a super admin unless the spec says otherwise.
  superAdmins: SuperAdmins = () => true,
): ResolveViewer {
  return async (request) => {
    // A Clavix user with an account or none yet (an invitee): the header is
    // the token's `sub`, the only thing a Clavix token tells.
    const sub = request.headers.get("x-spec-clavix-sub");
    if (sub !== null) {
      const account = await auth.accounts.findUser(sub);
      if (account) {
        return viewerOf(
          account,
          undefined,
          await auth.roles.roleOf(account.id),
          null,
          superAdmins(account.id),
        );
      }
      return provisionalViewer(
        { subject: sub, claims: {} } as never,
        superAdmins(sub),
      );
    }
    try {
      const current = await auth.accounts.authenticate(request);
      if (!current) return null;
      const role = await auth.roles.roleOf(current.user.id);
      return viewerOf(
        current.user,
        current.session,
        role,
        null,
        superAdmins(current.user.id),
      );
    } catch (error) {
      if (error instanceof JanusError && error.code === "USER_INACTIVE") {
        return null;
      }
      throw error;
    }
  };
}
