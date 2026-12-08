import type { Context } from "../http/context";
import { fail } from "../shared/errors";
import { isAdmin, isSuperAdmin } from "./access";

type ViewerContext = Pick<Context, "viewer">;

// The signed-in viewer, or a 401.
export function requireViewer(ctx: ViewerContext) {
  if (!ctx.viewer) throw fail("auth.errors.unauthenticated", { status: 401 });
  return ctx.viewer;
}

// The signed-in viewer of a session (the account flows: step-up, second
// factor, passkeys, sign-out): a 401 with none.
export const requireSessionViewer = requireViewer;

// What every operation of a member calls FIRST: the viewer, when it holds a
// role (admin or member). Refusals, in order:
//
// 1. 401 `auth.errors.unauthenticated`: no viewer;
// 2. 403 `auth.errors.forbidden`: no role (or several).
export function requireMember(ctx: ViewerContext) {
  const viewer = requireViewer(ctx);
  if (viewer.role === null) {
    throw fail("auth.errors.forbidden", { status: 403 });
  }
  return { viewer, role: viewer.role };
}

// What every administration operation calls FIRST: `requireMember`, then the
// role must be admin (403 `auth.errors.forbidden`).
export function requireAdmin(ctx: ViewerContext) {
  const member = requireMember(ctx);
  if (!isAdmin(member.role)) {
    throw fail("auth.errors.forbidden", { status: 403 });
  }
  return member;
}

// Whether the viewer is an administrator, for a field that shows more to one
// (never throws; the operation's own guard has run).
export const viewerIsAdmin = (ctx: ViewerContext) =>
  isAdmin(ctx.viewer?.role ?? null);

// What every companion, 18+ and companion-voice operation calls FIRST: the
// viewer must be a super admin. Anyone else (a member, a tenant admin, a
// signed-out caller) gets the refusal of a feature that does not exist: a 404
// `auth.errors.not-found`, with no hint that it is there.
export function requireSuperAdmin(ctx: ViewerContext) {
  const viewer = ctx.viewer;
  if (!isSuperAdmin(viewer)) {
    throw fail("auth.errors.not-found", { status: 404 });
  }
  return viewer;
}

// Whether the viewer is a super admin, for a field that shows more to one
// (never throws).
export const viewerIsSuperAdmin = (ctx: ViewerContext) =>
  isSuperAdmin(ctx.viewer);
