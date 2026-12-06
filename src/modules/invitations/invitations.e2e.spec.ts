import { expect, test } from "bun:test";
import { graphqlPost } from "~/app";
import { authApp, signedInAccount, tokenSent, uniqueEmail } from "~/auth";
import type { ClavixUser } from "../../config/clavix-users";

type Known = Pick<ClavixUser, "email" | "emailVerified" | "name">;

// The whole onboarding over /graphql, as the UI does it: an administrator
// invites, the invitee accepts from the mailed link as a signed-in Clavix viewer, and a member
// is then refused an administrator's mutation.
test("invite, accept as a Clavix viewer, then the role guard refuses the member", async () => {
  const clavixUsers = new Map<string, Known>();
  const kit = authApp(undefined, {
    clavixUsers: {
      user: async (sub) => {
        const known = clavixUsers.get(sub);
        return known
          ? {
              ...known,
              givenName: null,
              familyName: null,
              locale: null,
              picture: null,
            }
          : null;
      },
    },
  });
  const admin = await signedInAccount(kit, { role: "admin", name: "Root" });
  const post = async (
    query: string,
    variables: object,
    token?: string,
    clavix?: string,
  ) =>
    (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(clavix && { "x-spec-clavix-sub": clavix }),
      })
    ).json() as Promise<{
      data?: Record<string, { status?: string; id?: string; role?: string }>;
      errors?: { extensions?: { code?: string } }[];
    }>;

  const email = uniqueEmail("invitee");
  const invited = await post(
    "mutation($email: EmailAddress!) { inviteMember(email: $email, role: MEMBER) { id status } }",
    { email },
    admin.token,
  );
  expect(invited.data?.["inviteMember"]?.status).toBe("PENDING");
  await kit.auth.background.settled();
  const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");

  // The invitee signed up at Clavix: a viewer with no account yet.
  const sub = Bun.randomUUIDv7();
  const clavix = sub;
  clavixUsers.set(sub, { email, emailVerified: true, name: null });
  const acceptMutation =
    "mutation($token: String!) { acceptInvitation(token: $token) { id role } }";
  const anonymousAccept = await post(acceptMutation, { token });
  expect(anonymousAccept.errors?.[0]?.extensions?.code).toBe(
    "auth.errors.unauthenticated",
  );
  const other = Bun.randomUUIDv7();
  clavixUsers.set(other, {
    email: uniqueEmail("wrong"),
    emailVerified: true,
    name: null,
  });
  const wrong = await post(acceptMutation, { token }, undefined, other);
  expect(wrong.errors?.[0]?.extensions?.code).toBe(
    "invitations.errors.email-mismatch",
  );
  const accepted = await post(acceptMutation, { token }, undefined, clavix);
  expect(accepted.data?.["acceptInvitation"]).toMatchObject({
    id: sub,
    role: "MEMBER",
  });

  const refused = await post(
    "mutation($email: EmailAddress!) { inviteMember(email: $email, role: MEMBER) { id } }",
    { email: uniqueEmail("other") },
    undefined,
    clavix,
  );
  expect(refused.errors?.[0]?.extensions?.code).toBe("auth.errors.forbidden");

  const anonymous = await post(
    "mutation($email: EmailAddress!) { inviteMember(email: $email, role: MEMBER) { id } }",
    { email: uniqueEmail("anon") },
  );
  expect(anonymous.errors?.[0]?.extensions?.code).toBe(
    "auth.errors.unauthenticated",
  );
});
