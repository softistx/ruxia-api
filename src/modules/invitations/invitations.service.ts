import { InvalidCursorError } from "@softistx/janus";
import { isRole, type Role } from "../../auth/access";
import { type Auth, INVITATION_SCOPE } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import type { ClientLimit } from "../../limits/ports";
import { authCall, limited } from "../accounts";
import type { MemberProfiler, MemberRenamer } from "../members";
import { acceptOnce } from "./invitations.acceptance";
import { invalidCursor, notFound, notPending } from "./invitations.errors";
import type { InvitationPorts } from "./invitations.integrity";
import { issueInvitation } from "./invitations.issue";
import {
  type InvitationStatusName,
  type InvitationView,
  pageFilter,
  serialBy,
  viewOf,
} from "./invitations.utils";

// One acceptance at a time per `sub`, so two calls with the same token cannot
// make and remove each other's account.
const serial = serialBy();

// The invitations, for one request. The resolver ran the guard first (an
// administrator for the management; none for the preview and the acceptance,
// which `limit` counts by the caller's address).
export class InvitationsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly auth: Pick<
      Auth,
      "accounts" | "roles" | "mail" | "links" | "background"
    >,
    private readonly viewer: Viewer | null,
    private readonly limit: ClientLimit,
    // What Clavix says of the viewer: the address and its proof, never the token's.
    private readonly clavixUsers: ClavixUsers,
    private readonly now: () => Date,
    // The members module's write of a name (`memberRenamer`), never defaulted.
    private readonly rename: MemberRenamer,
    // The other modules' ports, passed explicitly (never defaulted).
    private readonly ports: InvitationPorts,
    // The profile Clavix keeps (`memberProfiler`); a spec may leave it out.
    private readonly profile?: MemberProfiler,
  ) {}

  private get actor() {
    if (!this.viewer) {
      throw new Error("invitations: an operation needs a viewer");
    }
    return this.viewer;
  }

  // Invites `email` with `role` and mails the link in the background (an
  // administrator's invitation carries no quota reference).
  invite(email: string, role: Role): Promise<InvitationView> {
    return issueInvitation(
      {
        mongo: this.mongo,
        auth: this.auth,
        limit: this.limit,
        now: this.now,
      },
      this.actor,
      email,
      role,
      null,
    );
  }

  // A page of invitations, newest first, optionally of one status.
  async list(args: {
    first?: number | null | undefined;
    after?: string | null | undefined;
    status?: InvitationStatusName | null | undefined;
  }) {
    const filter = pageFilter(args.status);
    const invitations = this.auth.accounts.invitations;
    try {
      const [page, total] = await Promise.all([
        invitations.list(INVITATION_SCOPE, {
          ...filter,
          order: "desc",
          limit: args.first ?? 20,
          after: args.after ?? null,
        }),
        invitations.count(INVITATION_SCOPE, filter),
      ]);
      const now = this.now();
      const names = await this.ports.names([
        ...new Set(
          page.items.flatMap((item) =>
            item.invitedBy === null ? [] : [item.invitedBy],
          ),
        ),
      ]);
      const nameOf = new Map(names.map((n) => [n.id, n.name]));
      return {
        edges: page.items.map((item) => ({
          node: {
            ...viewOf(item, now),
            invitedByName:
              item.invitedBy === null
                ? null
                : nameOf.get(item.invitedBy) || null,
          },
        })),
        pageInfo: {
          startCursor: args.after ?? null,
          endCursor: page.nextCursor,
          hasNextPage: page.nextCursor !== null,
          hasPreviousPage: args.after !== null && args.after !== undefined,
        },
        totalCount: total,
      };
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // Cancels a pending invitation: 404 for an unknown id, 409 for one that is
  // not pending any more.
  async revoke(id: string): Promise<InvitationView> {
    const invitations = this.auth.accounts.invitations;
    const found = await authCall(() =>
      invitations.get({ id, scope: INVITATION_SCOPE }),
    );
    if (!found) throw notFound();
    if (found.status !== "pending") throw notPending();
    const revoked = await authCall(() =>
      invitations.revoke({ id, scope: INVITATION_SCOPE, by: this.actor.id }),
    );
    return viewOf(revoked, this.now());
  }

  // What the page of an invitation link shows, for whoever holds the token.
  preview(token: string) {
    return limited(this.limit, "tokens", async () => {
      const preview = await authCall(() =>
        this.auth.accounts.invitations.preview(token),
      );
      return {
        email: preview.email,
        name: preview.name,
        role: isRole(preview.role) ? preview.role : "member",
        expiresAt: preview.expiresAt,
      };
    });
  }

  // Accepts the invitation for the signed-in Clavix viewer (who signed up or in
  // at Clavix first): the token proves the invitation, and the viewer's
  // verified address must be the invitation's. The account is made keyed on the
  // viewer's `sub` (no usable password: sign-in is Clavix's), holding the
  // invitation's role, and the member is recorded. Answers the viewer, now a
  // member. An address that already has an account is `already-member`.
  async accept(token: string, rawName?: string | null): Promise<Viewer> {
    const viewer = this.actor;
    return limited(this.limit, "tokens", () =>
      serial(viewer.id, () =>
        acceptOnce(
          {
            mongo: this.mongo,
            auth: this.auth,
            clavixUsers: this.clavixUsers,
            rename: this.rename,
            befriend: this.ports.befriend,
            profile: this.profile,
          },
          viewer,
          token,
          rawName,
        ),
      ),
    );
  }
}
