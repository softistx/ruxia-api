import { type Auth, INVITATION_SCOPE } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { ClientLimit } from "../../limits/ports";
import { authCall } from "../accounts";
import { limitedSocial } from "../social/social.errors";
import { notFound, notPending, quotaReached } from "./invitations.errors";
import type { InvitationPorts } from "./invitations.integrity";
import { issueInvitation } from "./invitations.issue";
import { serialBy, viewOf } from "./invitations.utils";

const LISTED = 100;

// One invitation at a time per member, so two calls cannot both take the last
// slot of a quota.
const serial = serialBy();

// A member's own invitations, for one request: the resolver ran the member
// guard first. An invitation counts against the quota while it is pending or
// accepted (janus keeps the member's id as its `ref`); revoking a pending one,
// or letting it lapse, gives the slot back.
export class MemberInvitationsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly auth: Pick<
      Auth,
      "accounts" | "mail" | "links" | "background"
    >,
    private readonly viewer: Viewer | null,
    private readonly limit: ClientLimit,
    private readonly now: () => Date,
    private readonly ports: InvitationPorts,
  ) {}

  private get actor() {
    if (!this.viewer) {
      throw new Error("invitations: an operation needs a viewer");
    }
    return this.viewer;
  }

  private async used(ref: string) {
    const invitations = this.auth.accounts.invitations;
    const [pending, accepted] = await Promise.all([
      invitations.count(INVITATION_SCOPE, {
        status: "pending",
        lapsed: "exclude",
        ref,
      }),
      invitations.count(INVITATION_SCOPE, { status: "accepted", ref }),
    ]);
    return pending + accepted;
  }

  // The member's quota and their invitations, newest first.
  async mine() {
    const ref = this.actor.id;
    const [quota, used, page] = await Promise.all([
      this.ports.quota(),
      this.used(ref),
      this.auth.accounts.invitations.list(INVITATION_SCOPE, {
        ref,
        order: "desc",
        limit: LISTED,
        after: null,
      }),
    ]);
    const now = this.now();
    return {
      quota,
      used,
      left: Math.max(0, quota - used),
      invitations: page.items.map((item) => viewOf(item, now)),
    };
  }

  // Invites an address as a member, within the quota; the mail goes out in the
  // background. 409 `invitations.errors.quota-reached` past the quota.
  invite(email: string) {
    const inviter = this.actor;
    return serial(inviter.id, async () => {
      await limitedSocial(this.ports.limit(inviter.id));
      const [quota, used] = await Promise.all([
        this.ports.quota(),
        this.used(inviter.id),
      ]);
      if (used >= quota) throw quotaReached(quota);
      return issueInvitation(
        {
          mongo: this.mongo,
          auth: this.auth,
          limit: this.limit,
          now: this.now,
        },
        inviter,
        email,
        "member",
        inviter.id,
      );
    });
  }

  // Cancels one of the member's own pending invitations. Another member's, or
  // an unknown id, is `not-found`.
  async revoke(id: string) {
    const invitations = this.auth.accounts.invitations;
    const found = await authCall(() =>
      invitations.get({ id, scope: INVITATION_SCOPE }),
    );
    if (!found || found.invitedBy !== this.actor.id) throw notFound();
    if (found.status !== "pending") throw notPending();
    const revoked = await authCall(() =>
      invitations.revoke({ id, scope: INVITATION_SCOPE, by: this.actor.id }),
    );
    return viewOf(revoked, this.now());
  }
}
