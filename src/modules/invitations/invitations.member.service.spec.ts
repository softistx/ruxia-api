import { afterAll, describe, expect, test } from "bun:test";
import { authApp, signedInAccount, tokenSent, uniqueEmail } from "~/auth";
import { sessionViewer } from "~/execute";
import { clearSocial, memberNames, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../config/db";
import { memberRenamer } from "../members";
import type { InvitationPorts } from "./invitations.integrity";
import { MemberInvitationsService } from "./invitations.member.service";
import { InvitationsService } from "./invitations.service";

const refused = (code: string) => ({ extensions: { code } });
const unlimited = async () => {};
const kit = authApp();

afterAll(clearSocial);

async function inviterWith(quota: number) {
  const account = await signedInAccount(kit, { name: "Inviter" });
  const viewer = await sessionViewer(kit, account.token);
  const inviter = await personOf(kit, { handle: uniqueHandle() });
  const ports: InvitationPorts = {
    names: memberNames,
    quota: async () => quota,
    befriend: (inviterId, memberId) =>
      inviter.friends.befriend(inviterId, memberId),
    limit: () => unlimited,
  };
  const service = new MemberInvitationsService(
    appMongo,
    kit.auth,
    viewer,
    unlimited,
    () => kit.clock.now(),
    ports,
  );
  return { service, viewer, ports };
}

describe("MemberInvitationsService", () => {
  test("invites within the quota and counts what is used", async () => {
    const { service } = await inviterWith(2);
    expect(await service.mine()).toMatchObject({ quota: 2, used: 0, left: 2 });
    await service.invite(uniqueEmail("one"));
    await service.invite(uniqueEmail("two"));
    expect(await service.mine()).toMatchObject({ used: 2, left: 0 });
    await expect(service.invite(uniqueEmail("three"))).rejects.toMatchObject(
      refused("invitations.errors.quota-reached"),
    );
  });

  test("revoking a pending invitation frees its slot", async () => {
    const { service } = await inviterWith(1);
    const first = await service.invite(uniqueEmail("one"));
    await service.revoke(first.id);
    expect(await service.mine()).toMatchObject({ used: 0, left: 1 });
    await service.invite(uniqueEmail("two"));
  });

  test("a member revokes only their own invitations", async () => {
    const a = await inviterWith(3);
    const b = await inviterWith(3);
    const invitation = await a.service.invite(uniqueEmail("one"));
    await expect(b.service.revoke(invitation.id)).rejects.toMatchObject(
      refused("invitations.errors.not-found"),
    );
    expect((await b.service.mine()).invitations).toEqual([]);
    expect((await a.service.mine()).invitations).toHaveLength(1);
  });

  test("an accepted invitation makes the two friends and still counts", async () => {
    const account = await signedInAccount(kit, { name: "Inviter" });
    const viewer = await sessionViewer(kit, account.token);
    const inviter = await personOf(kit, { handle: uniqueHandle() });
    const ports: InvitationPorts = {
      names: memberNames,
      quota: async () => 1,
      befriend: (a, b) => inviter.friends.befriend(a, b),
      limit: () => unlimited,
    };
    const mine = new MemberInvitationsService(
      appMongo,
      kit.auth,
      { ...viewer, id: inviter.id },
      unlimited,
      () => kit.clock.now(),
      ports,
    );
    const email = uniqueEmail("guest");
    await mine.invite(email);
    await kit.auth.background.settled();
    const token = tokenSent(kit.mailer, email, "/auth/accept-invitation");
    const sub = Bun.randomUUIDv7();
    const accepting = new InvitationsService(
      appMongo,
      kit.auth,
      { ...viewer, id: sub, email: "", name: "", role: null },
      unlimited,
      {
        user: async () => ({
          email,
          emailVerified: true,
          name: null,
          givenName: null,
          familyName: null,
          locale: null,
          picture: null,
        }),
      },
      () => kit.clock.now(),
      memberRenamer(appMongo),
      ports,
    );
    await accepting.accept(token, "Guest");
    const friends = await inviter.friends.list({});
    expect(friends.edges.map((e) => e.node.memberId)).toEqual([sub]);
    expect(await mine.mine()).toMatchObject({ used: 1, left: 0 });
  });
});
