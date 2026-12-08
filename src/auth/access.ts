// Roles (docs/spec.md, section 4.15). A member holds ONE role (CONTEXT.md
// "Role"); the role's relation in janus is named after it, in the plural.
export const roles = ["admin", "member"] as const;
export type Role = (typeof roles)[number];

// The janus object every role is held on: single tenant, one platform.
export const platform = { type: "platform", id: "ruxia" } as const;

// A role as janus names its relation on the platform: `admin` is `admins`.
export const relationOf = (role: Role) => `${role}s` as const;
export type RoleRelation = ReturnType<typeof relationOf>;

export const isRole = (value: unknown): value is Role =>
  roles.includes(value as Role);

// The only place that asks whether a role is the administrator's; every other
// file goes through `requireAdmin` (src/auth/guards.ts).
export const isAdmin = (role: Role | null) => role === "admin";

// The only place that asks whether a viewer is a super admin: one of the Clavix
// subjects of `SUPER_ADMIN_SUBS` (src/config/env.ts), read when the viewer is
// built. Distinct from the tenant `admin` role. Companions and the 18+ layer
// are theirs alone; every other file goes through `requireSuperAdmin`
// (src/auth/guards.ts).
export const isSuperAdmin = <V extends { superAdmin: boolean }>(
  viewer: V | null | undefined,
): viewer is V => viewer?.superAdmin === true;

// Whether a Clavix subject is a super admin: `SUPER_ADMIN_SUBS` at run time, a
// spec's own rule in a spec.
export type SuperAdmins = (sub: string) => boolean;

export const superAdminsOf =
  (subs: ReadonlySet<string>): SuperAdmins =>
  (sub) =>
    subs.has(sub);
