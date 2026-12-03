import { randomBytes } from "node:crypto";
import { InvalidCursorError } from "@softistx/janus";
import { isRole, type Role } from "../../auth/access";
import { type Auth, INVITATION_SCOPE } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type { ClavixUsers } from "../../config/clavix-users";
import type { AppMongo } from "../../config/db";
import type { ClientLimit } from "../../limits/ports";
import { fail, invalid } from "../../shared/errors";
import { authCall, limited } from "../accounts";
import type { MemberRenamer } from "../members";
import {
  alreadyMember,
  emailMismatch,
  invalidCursor,
  notFound,
  notPending,
} from "./invitations.errors";
import {
  type InvitationStatusName,
  type InvitationView,
  nameOfEmail,
  pageFilter,
  viewOf,
} from "./invitations.utils";

const ORGANIZATION = "ruxia";

// The acceptances in flight, by `sub`: one at a time per account, so two calls
// with the same token cannot make and remove each other's account.
const accepting = new Map<string, Promise<unknown>>();
async function serial<T>(sub: string, run: () => Promise<T>): Promise<T> {
  const before = accepting.get(sub) ?? Promise.resolve();
  const turn = before.catch(() => {}).then(run);
  const tail = turn.catch(() => {});
  accepting.set(sub, tail);
  try {
    return await turn;
  } finally {
    if (accepting.get(sub) === tail) accepting.delete(sub);
  }
}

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
  ) {}

  private get actor() {
    if (!this.viewer) {
      throw new Error("invitations: an operation needs a viewer");
    }
    return this.viewer;
  }

  // Invites `email` with `role` and mails the link in the background. The
  // address starts with the part before its @ as its name; the invitee sets
  // their own on accepting.
  async invite(rawEmail: string, role: Role): Promise<InvitationView> {
    const email = rawEmail.trim().toLowerCase();
    const inviter = this.actor;
    if ((await this.mongo.db.members.count({ email })) > 0) {
      throw alreadyMember();
    }
    const name = nameOfEmail(email);
    const issued = await limited(this.limit, "mail", () =>
      authCall(() =>
        this.auth.accounts.invitations.issue({
          scope: INVITATION_SCOPE,
          email,
          name,
          role,
          invitedBy: { id: inviter.id },
        }),
      ),
    );
    const link = this.auth.links.acceptInvitation(issued.code);
    const { expiresAt } = issued.invitation;
    this.auth.background.run("invitation mail", () =>
      this.auth.mail.invitation(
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
    return viewOf(issued.invitation, this.now());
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
      return {
        edges: page.items.map((item) => ({ node: viewOf(item, now) })),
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
    // A member who sends the token again (a retry after the answer was lost)
    // is told so, not that the used token is invalid.
    if (viewer.role !== null) throw alreadyMember();
    return limited(this.limit, "tokens", () =>
      serial(viewer.id, () => this.acceptOnce(viewer, token, rawName)),
    );
  }

  private async acceptOnce(
    viewer: Viewer,
    token: string,
    rawName?: string | null,
  ): Promise<Viewer> {
    const invitations = this.auth.accounts.invitations;
    const preview = await authCall(() => invitations.preview(token));
    const known = await this.clavixUsers.user(viewer.id);
    if (known === null) {
      throw fail("auth.errors.unauthenticated", { status: 401 });
    }
    if (
      !known.emailVerified ||
      known.email.toLowerCase() !== preview.email.toLowerCase()
    ) {
      throw emailMismatch();
    }
    const name = (rawName ?? known.name ?? preview.name).trim();
    if (name === "") {
      throw invalid([{ path: "name", code: "validation.errors.required" }]);
    }
    const accounts = this.auth.accounts;
    const existing = await accounts.findUser(viewer.id);
    // An account of this `sub` that holds no role and no member record is
    // the leftover of an acceptance that stopped half-way: it is resumed.
    const resuming =
      existing !== null &&
      viewer.role === null &&
      existing.email.toLowerCase() === preview.email.toLowerCase() &&
      (await this.mongo.db.members.count({ _id: viewer.id })) === 0;
    if (
      !resuming &&
      (viewer.role !== null ||
        existing ||
        (await accounts.user.findByEmail(preview.email)))
    ) {
      throw alreadyMember();
    }
    // The account of this `sub`, with a password nobody knows: the janus
    // acceptance below needs one for a new account, and sign-in is Clavix's.
    const created =
      resuming && existing
        ? existing
        : await authCall(() =>
            accounts.user.create(
              { email: preview.email, name: preview.name },
              { id: viewer.id },
            ),
          );
    // Only a refusal of the acceptance itself removes the account: once it
    // ran, the role is granted and the member recorded, and the account stays.
    let accepted: Awaited<ReturnType<typeof invitations.accept>>;
    try {
      accepted = await authCall(() =>
        invitations.accept({
          code: token,
          password: randomBytes(32).toString("base64url"),
        }),
      );
    } catch (error) {
      if (!resuming) await this.discard(created.id);
      throw error;
    }
    if (accepted.status === "signIn") {
      if (!resuming) await this.discard(created.id);
      throw alreadyMember();
    }
    // The name is best-effort and idempotent: a failure is logged and the
    // member keeps the invitation's name until it is changed.
    let stored = preview.name;
    try {
      const user = await authCall(() =>
        accounts.user.update(created, { name }),
      );
      await this.rename(user.id, name);
      stored = name;
    } catch (error) {
      console.error("invitation accepted, name not saved", error);
    }
    return {
      ...viewer,
      email: preview.email,
      name: stored,
      emailVerified: true,
      role: await this.auth.roles.roleOf(created.id),
    };
  }

  // Removes an account this call made when the acceptance failed, unless a
  // concurrent acceptance has since granted it a role.
  private async discard(id: string) {
    try {
      if ((await this.auth.roles.roleOf(id)) !== null) return;
      const users = this.auth.accounts.user;
      await users.delete(await users.get(id));
    } catch (error) {
      console.error("invitation: the account made was not removed", error);
    }
  }
}
