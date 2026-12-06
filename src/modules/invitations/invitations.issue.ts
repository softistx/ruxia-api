import type { Role } from "../../auth/access";
import { type Auth, INVITATION_SCOPE } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { ClientLimit } from "../../limits/ports";
import { authCall, limited } from "../accounts";
import { alreadyMember } from "./invitations.errors";
import { type InvitationView, nameOfEmail, viewOf } from "./invitations.utils";

const ORGANIZATION = "ruxia";

// What issuing an invitation reads and writes.
export interface IssueDeps {
  mongo: Pick<AppMongo, "db">;
  auth: Pick<Auth, "accounts" | "mail" | "links" | "background">;
  limit: ClientLimit;
  now: () => Date;
}

// Invites `email` with `role` on behalf of `inviter` and mails the link in the
// background. The address starts with the part before its @ as its name; the
// invitee sets their own on accepting. `ref` is the application's reference
// janus keeps on the invitation (a member's invitations carry their own id, to
// count a quota); the administrators' carry none.
export async function issueInvitation(
  deps: IssueDeps,
  inviter: Viewer,
  rawEmail: string,
  role: Role,
  ref: string | null,
): Promise<InvitationView> {
  const email = rawEmail.trim().toLowerCase();
  if ((await deps.mongo.db.members.count({ email })) > 0) {
    throw alreadyMember();
  }
  const name = nameOfEmail(email);
  const issued = await limited(deps.limit, "mail", () =>
    authCall(() =>
      deps.auth.accounts.invitations.issue({
        scope: INVITATION_SCOPE,
        email,
        name,
        role,
        invitedBy: { id: inviter.id },
        ...(ref === null ? {} : { ref }),
      }),
    ),
  );
  const link = deps.auth.links.acceptInvitation(issued.code);
  const { expiresAt } = issued.invitation;
  deps.auth.background.run("invitation mail", () =>
    deps.auth.mail.invitation(
      { email, name },
      {
        inviter: inviter.name,
        organization: ORGANIZATION,
        role,
        link,
        expiresAt,
      },
    ),
  );
  return viewOf(issued.invitation, deps.now());
}
