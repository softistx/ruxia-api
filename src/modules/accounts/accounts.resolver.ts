import type { Resolvers } from "@/generated/graphql/resolvers";
import { fail } from "../../shared/errors";
import { confirmedUntil } from "./accounts.utils";

// The account flows are Clavix's (sign-in, passwords, passkeys, second factor);
// `viewer` reads the context's viewer, which the Clavix resource resolved from
// the access token, and refuses nothing.
export const accounts: Resolvers = {
  Query: {
    // A Clavix user with no account yet (no address) is not a viewer: null.
    viewer: (_, __, ctx) => (ctx.viewer?.email === "" ? null : ctx.viewer),
  },
  Role: { ADMIN: "admin", MEMBER: "member" },
  // A viewer with no role has no access: asking for its role is refused, as
  // any operation would be.
  Viewer: {
    role: (viewer) => {
      if (viewer.role === null)
        throw fail("auth.errors.forbidden", { status: 403 });
      return viewer.role;
    },
    locale: (viewer) => (viewer.locale === "en" ? "EN" : "FR"),
    sessionConfirmedUntil: (viewer) =>
      confirmedUntil(viewer.sessionAuthenticatedAt),
  },
};
