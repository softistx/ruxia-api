import type { Role } from "./access";

// Who sends the request: the account of a Clavix access token, or null. `id` is
// the token's `sub`, which is also the member's id and which every write stamps
// as its actor.
export interface Viewer {
  id: string;
  email: string;
  name: string;
  // The account's one role on the platform; null when it holds none or several
  // (fails closed: no permission).
  role: Role | null;
  // An active TOTP second factor (janus reads it off the account).
  hasSecondFactor: boolean;
  // Whether the address is proved: for a Clavix viewer the token's
  // `email_verified` (Clavix owns the address), else janus's flag.
  emailVerified: boolean;
  // The language of the account's mails and notices; French when it holds none.
  locale: "en" | "fr";
  // When the request's session ends; null when no session was read (a fake
  // in a spec).
  sessionExpiresAt: Date | null;
  // The request's session id; null when no session was read.
  sessionId: string | null;
  // When the session last proved who it is (its sign-in or its last step-up),
  // which renewal never moves; null when no session was read. Sensitive
  // operations read it.
  sessionAuthenticatedAt: Date | null;
  // Whether the account is a super admin (`SUPER_ADMIN_SUBS`): the only one who
  // sees companions and the 18+ layer. Never read outside src/auth.
  superAdmin: boolean;
}

// The viewer as the GraphQL type `Viewer` is mapped to (codegen.ts): the
// generated types already declare a `Viewer`.
export type ViewerModel = Viewer;

// A janus account as the API's viewer, with the session it signed in with.
export const viewerOf = (
  user: {
    id: string;
    email: string;
    name: string;
    hasSecondFactor: boolean;
    emailVerified?: boolean | undefined;
    locale?: "en" | "fr" | undefined;
  },
  session?: { id?: string; expiresAt: Date; authenticatedAt?: Date },
  role: Role | null = null,
  // The sign-in time when there is no janus session (a Clavix token's `auth_time`).
  authenticatedAt: Date | null = null,
  superAdmin = false,
): Viewer => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role,
  hasSecondFactor: user.hasSecondFactor,
  emailVerified: user.emailVerified ?? false,
  locale: user.locale ?? "fr",
  sessionExpiresAt: session?.expiresAt ?? null,
  sessionId: session?.id ?? null,
  sessionAuthenticatedAt: session?.authenticatedAt ?? authenticatedAt,
  superAdmin,
});

// How the request's viewer is read: null for an anonymous request. A store
// that cannot answer rejects, and the request is answered 503.
export type ResolveViewer = (request: Request) => Promise<Viewer | null>;

export const anonymous: ResolveViewer = async () => null;
