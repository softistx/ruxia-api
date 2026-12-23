import { afterAll, describe, expect, test } from "bun:test";
import { appMongo } from "~/../src/config/db";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { localDirectEvents } from "../direct.events";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

type Circle = [Person, Person, Person, Person, Person, Person, ...Person[]];

// A person who is a friend of every `others`.
async function circle(count: number) {
  const events = localDirectEvents();
  const people: Person[] = [];
  const handles: string[] = [];
  for (let i = 0; i < count; i++) {
    const handle = uniqueHandle();
    handles.push(handle);
    people.push(await personOf(kit, { name: `P${i}`, handle, events, now }));
  }
  const [first, ...rest] = people;
  for (const [i, other] of rest.entries()) {
    await first?.friends.request(handles[i + 1] ?? "");
    const [request] = await other.friends.requests("INCOMING");
    await other.friends.respond(request?.id ?? "", true);
  }
  return people as Circle;
}

const adult = (id: string) =>
  appMongo.db.members.raw.updateOne({ _id: id } as never, {
    $set: { adultConfirmedAt: new Date() },
  });

describe("GroupsService", () => {
  test("creates a group, its members read it; a non-member gets not-found", async () => {
    const [ada, bob, cy] = await circle(3);
    const stranger = await personOf(kit, { handle: uniqueHandle() });
    const group = await ada.groups.create({
      name: "  Les   amis ",
      memberIds: [bob.id],
    });
    expect(group).toMatchObject({
      name: "Les amis",
      memberCount: 2,
      myRole: "ADMIN",
    });
    expect((await bob.groups.get(group.id)).myRole).toBe("MEMBER");
    expect((await bob.groups.list()).map((g) => g.id)).toEqual([group.id]);
    await expect(stranger.groups.get(group.id)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    // Not a friend of bob: cannot be added by bob, and bob is no admin.
    await expect(
      bob.groups.addMembers(group.id, [cy.id]),
    ).rejects.toMatchObject(refused("social.errors.not-admin"));
    await expect(
      ada.groups.create({ name: "   ", memberIds: [] }),
    ).rejects.toMatchObject(refused("social.errors.empty-name"));
  });

  test("an admin adds friends and promotes; members are listed admins first", async () => {
    const [ada, bob, cy] = await circle(3);
    const group = await ada.groups.create({ name: "G", memberIds: [bob.id] });
    await ada.groups.addMembers(group.id, [cy.id]);
    await ada.groups.setRole(group.id, cy.id, "ADMIN");
    const members = await cy.groups.members(group.id);
    expect(members.map((m) => m.role)).toEqual(["ADMIN", "ADMIN", "MEMBER"]);
    // Someone who is not a friend cannot be added.
    const stranger = await personOf(kit, { handle: uniqueHandle() });
    await expect(
      ada.groups.addMembers(group.id, [stranger.id]),
    ).rejects.toMatchObject(refused("social.errors.not-friends"));
  });

  test("the last admin cannot leave; any member can; a sole member's leaving deletes the group", async () => {
    const [ada, bob] = await circle(2);
    const group = await ada.groups.create({ name: "G", memberIds: [bob.id] });
    await expect(ada.groups.leave(group.id)).rejects.toMatchObject(
      refused("social.errors.last-admin"),
    );
    await bob.groups.leave(group.id);
    await expect(bob.groups.get(group.id)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    const scope = { conversationId: group.id };
    expect(bob.leftCalls).toEqual([{ scope, memberId: bob.id }]);
    await ada.groups.leave(group.id);
    expect(ada.leftCalls).toEqual([{ scope, memberId: ada.id }]);
    expect(await appMongo.db.groups.findById(group.id)).toBeUndefined();
  });

  test("removing a member takes them out of the group's call", async () => {
    const [ada, bob] = await circle(2);
    const group = await ada.groups.create({ name: "G", memberIds: [bob.id] });
    await ada.groups.removeMember(group.id, bob.id);
    expect(ada.leftCalls).toEqual([
      { scope: { conversationId: group.id }, memberId: bob.id },
    ]);
  });

  test("an invitation link joins, once expired or revoked it does not", async () => {
    const [ada, bob] = await circle(2);
    const group = await ada.groups.create({ name: "G", memberIds: [] });
    const link = await ada.groups.createInvite(group.id);
    expect(await bob.groups.invitePreview(link.token)).toMatchObject({
      name: "G",
      memberCount: 1,
      alreadyMember: false,
    });
    expect((await bob.groups.join(link.token)).memberCount).toBe(2);
    await ada.groups.revokeInvites(group.id);
    await expect(bob.groups.invitePreview(link.token)).rejects.toMatchObject(
      refused("social.errors.invalid-invite"),
    );
    await expect(ada.groups.join("nope")).rejects.toMatchObject(
      refused("social.errors.invalid-invite"),
    );
  });

  test("an 18+ group is hidden from and refused to members who are not adults", async () => {
    const [ada, bob] = await circle(2);
    await expect(
      ada.groups.create({ name: "X", adultsOnly: true, memberIds: [] }),
    ).rejects.toMatchObject(refused("social.errors.adults-only"));
    await adult(ada.id);
    const group = await ada.groups.create({
      name: "X",
      adultsOnly: true,
      memberIds: [],
    });
    await expect(
      ada.groups.addMembers(group.id, [bob.id]),
    ).rejects.toMatchObject(refused("social.errors.adults-only"));
    const link = await ada.groups.createInvite(group.id);
    await expect(bob.groups.join(link.token)).rejects.toMatchObject(
      refused("social.errors.adults-only"),
    );
    await adult(bob.id);
    expect((await bob.groups.join(link.token)).adultsOnly).toBe(true);
  });

  test("a group holds 100 members at most", async () => {
    const [ada, bob] = await circle(2);
    const group = await ada.groups.create({ name: "G", memberIds: [] });
    const filler = Array.from({ length: 99 }, () => ({
      memberId: Bun.randomUUIDv7(),
      role: "MEMBER" as const,
      joinedAt: new Date(),
    }));
    await appMongo.db.groups.raw.updateOne(
      { _id: group.id } as never,
      {
        $push: { members: { $each: filler } },
      } as never,
    );
    await expect(
      ada.groups.addMembers(group.id, [bob.id]),
    ).rejects.toMatchObject(refused("social.errors.group-full"));
  });

  test("mute is per member", async () => {
    const [ada, bob] = await circle(2);
    const group = await ada.groups.create({ name: "G", memberIds: [bob.id] });
    await bob.groups.mute(group.id, true);
    expect((await bob.groups.get(group.id)).muted).toBe(true);
    expect((await ada.groups.get(group.id)).muted).toBe(false);
  });
});
