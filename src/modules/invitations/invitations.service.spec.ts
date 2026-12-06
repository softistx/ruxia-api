import { describe, expect, test } from "bun:test";
import {
  type AuthApp,
  authApp,
  signedInAccount,
  tokenSent,
  uniqueEmail,
} from "~/auth";
import { sessionViewer } from "~/execute";
import { noClavixUsers } from "../../config/clavix-users";
import { appMongo } from "../../config/db";
import { type MemberRenamer, memberRenamer } from "../members";
import type { InvitationPorts } from "./invitations.integrity";
import { InvitationsService } from "./invitations.service";

const uuidv7 = () => Bun.randomUUIDv7();
const refused = (code: string) => ({ extensions: { code } });
const unlimited = async () => {};
const ports: InvitationPorts = {
  names: async () => [],
  quota: async () => 5,
  befriend: async () => {},
  limit: () => async () => {},
};

async function adminService(kit: AuthApp) {
  const admin = await signedInAccount(kit, { role: "admin", name: "Root" });
  const viewer = await sessionViewer(kit, admin.token);
  const service = new InvitationsService(
    appMongo,
    kit.auth,
    viewer,
    unlimited,
    noClavixUsers,
    () => kit.clock.now(),
    memberRenamer(appMongo),
    ports,
  );
  return { admin, service };
}

const anonymousService = (kit: AuthApp) =>
  new InvitationsService(
    appMongo,
    kit.auth,
    null,
    unlimited,
    noClavixUsers,
    () => kit.clock.now(),
    memberRenamer(appMongo),
    ports,
  );

// A Clavix user with no account yet: signed in, a member of nothing.
const inviteeService = (
  kit: AuthApp,
  {
    sub,
    email,
    verified = true,
    rename = memberRenamer(appMongo),
  }: {
    sub: string;
    email: string;
    verified?: boolean;
    rename?: MemberRenamer;
  },
) =>
  new InvitationsService(
    appMongo,
    kit.auth,
    {
      id: sub,
      email: "",
      name: "",
      role: null,
      hasSecondFactor: false,
      emailVerified: false,
      locale: "fr",
      sessionExpiresAt: null,
      sessionId: null,
      sessionAuthenticatedAt: null,
    },
    unlimited,
    // What Clavix says of the signed-in user.
    {
      user: async () => ({
        email,
        emailVerified: verified,
        name: null,
        givenName: null,
        familyName: null,
        locale: null,
        picture: null,
      }),
    },
    () => kit.clock.now(),
    rename,
    ports,
  );

describe("InvitationsService", () => {
  test("invites an address, mails the link and lists it as pending", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("guest");
    const invitation = await service.invite(
      ` ${email.toUpperCase()} `,
      "member",
    );
    expect(invitation).toMatchObject({
      email,
      role: "member",
      status: "PENDING",
    });
    await kit.auth.background.settled();
    expect(
      tokenSent(kit.mailer, email, "/auth/accept-invitation"),
    ).toBeTruthy();
    const page = await service.list({ status: "PENDING", first: 100 });
    expect(page.edges.map((edge) => edge.node.id)).toContain(invitation.id);
  });

  test("an address that is already a member is refused", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const member = await signedInAccount(kit);
    await expect(service.invite(member.email, "member")).rejects.toMatchObject(
      refused("invitations.errors.already-member"),
    );
  });

  test("inviting an address again leaves one pending invitation for it", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("twice");
    await service.invite(email, "member");
    await service.invite(email, "admin");
    const page = await service.list({ status: "PENDING", first: 100 });
    const held = page.edges.filter((edge) => edge.node.email === email);
    expect(held).toHaveLength(1);
    expect(held[0]?.node.role).toBe("admin");
  });

  test("a pending invitation past its date is EXPIRED", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const invitation = await service.invite(uniqueEmail("late"), "member");
    kit.clock.advance(
      invitation.expiresAt.getTime() - kit.clock.now().getTime() + 1000,
    );
    const page = await service.list({ status: "EXPIRED", first: 100 });
    expect(page.edges.map((edge) => edge.node.id)).toContain(invitation.id);
  });

  test("revokes a pending invitation once, and an unknown id is not-found", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const invitation = await service.invite(uniqueEmail("gone"), "member");
    expect((await service.revoke(invitation.id)).status).toBe("REVOKED");
    await expect(service.revoke(invitation.id)).rejects.toMatchObject(
      refused("invitations.errors.not-pending"),
    );
    await expect(service.revoke("nope")).rejects.toMatchObject(
      refused("invitations.errors.not-found"),
    );
  });

  test("a bad token is invalid; a good one previews, then the Clavix viewer accepts with the chosen name", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const anonymous = anonymousService(kit);
    await expect(anonymous.preview("bad-token")).rejects.toMatchObject(
      refused("invitations.errors.invalid"),
    );
    const email = uniqueEmail("new");
    await service.invite(email, "admin");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    expect(await anonymous.preview(token)).toMatchObject({
      email,
      role: "admin",
    });
    const sub = uuidv7();
    const invitee = inviteeService(kit, { sub, email });
    const viewer = await invitee.accept(token, "  Nora  ");
    expect(viewer).toMatchObject({ id: sub, name: "Nora", role: "admin" });
    const member = await appMongo.db.members.find({ email }).toArray();
    expect(member[0]).toMatchObject({ _id: sub, name: "Nora" });
    expect((await kit.auth.accounts.findUser(sub))?.email).toBe(email);
    await expect(invitee.accept(token, "Nora")).rejects.toMatchObject(
      refused("invitations.errors.already-member"),
    );
  });

  test("an unverified or different address is refused and the invitation stays", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("guarded");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    const mismatch = refused("invitations.errors.email-mismatch");
    await expect(
      inviteeService(kit, { sub: uuidv7(), email, verified: false }).accept(
        token,
        "Nora",
      ),
    ).rejects.toMatchObject(mismatch);
    await expect(
      inviteeService(kit, {
        sub: uuidv7(),
        email: uniqueEmail("other"),
      }).accept(token, "Nora"),
    ).rejects.toMatchObject(mismatch);
    expect(await anonymousService(kit).preview(token)).toMatchObject({ email });
  });

  test("without a name the Clavix name stays", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("noname");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    const viewer = await inviteeService(kit, { sub: uuidv7(), email }).accept(
      token,
    );
    expect(viewer.name).toBe(email.split("@")[0] as string);
  });

  test("accepting needs a signed-in viewer", async () => {
    const kit = authApp();
    await expect(
      anonymousService(kit).accept("token", "Nora"),
    ).rejects.toThrow();
  });

  test("a blank name is a validation issue", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("blank");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    await expect(
      inviteeService(kit, { sub: uuidv7(), email }).accept(token, "   "),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
  });

  test("a refused acceptance removes the account it made; a failure after it keeps the account and the member", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("halfway");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");

    // The acceptance itself refuses: the account made for it goes.
    const refusing = new Proxy(kit.auth, {
      get: (target, key) =>
        key === "accounts"
          ? new Proxy(target.accounts, {
              get: (accounts, name) =>
                name === "invitations"
                  ? new Proxy(accounts.invitations, {
                      get: (invites, method) =>
                        method === "accept"
                          ? async () => {
                              throw new Error("accept refused");
                            }
                          : Reflect.get(invites, method),
                    })
                  : Reflect.get(accounts, name),
            })
          : Reflect.get(target, key),
    });
    const sub = uuidv7();
    await expect(
      inviteeService({ ...kit, auth: refusing }, { sub, email }).accept(
        token,
        "Nora",
      ),
    ).rejects.toThrow("accept refused");
    expect(await kit.auth.accounts.findUser(sub)).toBeNull();

    // The member write fails after the acceptance ran: nothing is removed, the
    // viewer is answered, and a retry is a clean already-member.
    const kept = uuidv7();
    const viewer = await inviteeService(kit, {
      sub: kept,
      email,
      rename: async () => {
        throw new Error("the member write failed");
      },
    }).accept(token, "Nora");
    expect(viewer).toMatchObject({ id: kept, role: "member" });
    expect(await kit.auth.accounts.findUser(kept)).not.toBeNull();
    expect(await appMongo.db.members.count({ _id: kept })).toBe(1);
    await expect(
      new InvitationsService(
        appMongo,
        kit.auth,
        { ...viewer, role: "member" },
        unlimited,
        noClavixUsers,
        () => kit.clock.now(),
        memberRenamer(appMongo),
        ports,
      ).accept(token, "Nora"),
    ).rejects.toMatchObject(refused("invitations.errors.already-member"));
  });

  test("an account left with no role and no member is resumed", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const second = uniqueEmail("leftover");
    await service.invite(second, "member");
    await kit.auth.background.settled();
    const again = tokenSent(kit.mailer, second, "/auth/accept-invitation");
    const resumed = uuidv7();
    await kit.auth.accounts.user.create(
      { email: second, name: "Left" },
      { id: resumed },
    );
    const viewer = await inviteeService(kit, {
      sub: resumed,
      email: second,
    }).accept(again, "Nora");
    expect(viewer).toMatchObject({ id: resumed, role: "member" });
  });

  test("two acceptances with one token and one sub: one wins, the account stays", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("race");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    const sub = uuidv7();
    const results = await Promise.allSettled([
      inviteeService(kit, { sub, email }).accept(token, "Nora"),
      inviteeService(kit, { sub, email }).accept(token, "Nora"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await kit.auth.roles.roleOf(sub)).toBe("member");
    expect(await appMongo.db.members.count({ _id: sub })).toBe(1);
  });

  test("the member write throws after the role was granted: the account and its role go, and the retry succeeds", async () => {
    const kit = authApp();
    const { service } = await adminService(kit);
    const email = uniqueEmail("joined");
    await service.invite(email, "member");
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    const sub = uuidv7();
    let first = true;
    // As janus does when `onJoined` throws: the role was set, then the whole
    // acceptance is refused and the invitation stays pending.
    const flaky = new Proxy(kit.auth, {
      get: (target, key) =>
        key === "accounts"
          ? new Proxy(target.accounts, {
              get: (accounts, name) =>
                name === "invitations"
                  ? new Proxy(accounts.invitations, {
                      get: (invites, method) =>
                        method === "accept"
                          ? async (...args: unknown[]) => {
                              if (first) {
                                first = false;
                                await target.roles.setRole(sub, "member");
                                throw new Error("onJoined failed");
                              }
                              return (
                                invites.accept as (...a: unknown[]) => unknown
                              )(...args);
                            }
                          : Reflect.get(invites, method),
                    })
                  : Reflect.get(accounts, name),
            })
          : Reflect.get(target, key),
    });
    const invitee = inviteeService({ ...kit, auth: flaky }, { sub, email });
    await expect(invitee.accept(token, "Nora")).rejects.toThrow(
      "onJoined failed",
    );
    expect(await kit.auth.accounts.findUser(sub)).toBeNull();
    expect(await kit.auth.roles.roleOf(sub)).toBeNull();
    const viewer = await invitee.accept(token, "Nora");
    expect(viewer).toMatchObject({ id: sub, role: "member" });
    expect(await appMongo.db.members.count({ _id: sub })).toBe(1);
  });
});
