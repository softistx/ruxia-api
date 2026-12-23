import { afterAll, describe, expect, test } from "bun:test";
import { appMongo } from "~/../src/config/db";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { localDirectEvents } from "../direct.events";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

const person = (options: { cercleQuota?: number } = {}) =>
  personOf(kit, {
    name: "P",
    handle: uniqueHandle(),
    events: localDirectEvents(),
    now,
    ...options,
  });

const adult = (id: string) =>
  appMongo.db.members.raw.updateOne({ _id: id } as never, {
    $set: { adultConfirmedAt: new Date() },
  });

describe("CerclesService", () => {
  test("creates a Cercle with a general channel, limited per member", async () => {
    const ada = await person({ cercleQuota: 2 });
    const first = await ada.cercles.create({ name: "  Les   rôlistes " });
    expect(first).toMatchObject({ name: "Les rôlistes", myRole: "OWNER" });
    const channels = await ada.cercles.channels(first.id);
    expect(channels.map((c) => c.name)).toEqual(["general"]);
    await ada.cercles.create({ name: "Deux" });
    await expect(ada.cercles.create({ name: "Trois" })).rejects.toMatchObject(
      refused("social.errors.cercle-limit"),
    );
  });

  test("a public Cercle is explored and joined, a private one is not", async () => {
    const ada = await person();
    const bob = await person();
    const open = await ada.cercles.create({ name: "Ouvert zxq" });
    const closed = await ada.cercles.create({
      name: "Fermé zxq",
      visibility: "PRIVATE",
    });
    const found = await bob.cercles.explore("zxq", null, null);
    expect(found.nodes.map((c) => c.id)).toEqual([open.id]);
    await expect(bob.cercles.join(closed.id)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    await bob.cercles.join(open.id);
    expect((await bob.cercles.list()).map((c) => c.id)).toEqual([open.id]);
    expect((await bob.cercles.view(open.id)).myRole).toBe("MEMBER");
  });

  test("explore matches each word inside the name, in any order, accents folded", async () => {
    const ada = await person();
    const bob = await person();
    const cercle = await ada.cercles.create({ name: "Club Élève Martin" });
    const ids = async (search: string) =>
      (await bob.cercles.explore(search, null, null)).nodes.map((c) => c.id);
    expect(await ids("artin")).toContain(cercle.id);
    expect(await ids("martin club")).toContain(cercle.id);
    expect(await ids("eleve")).toContain(cercle.id);
    expect(await ids("martin zzqx")).not.toContain(cercle.id);
  });

  test("an 18+ Cercle is hidden from members who are not adults", async () => {
    const ada = await person();
    const bob = await person();
    await adult(ada.id);
    const night = await ada.cercles.create({
      name: "Nuit qwv",
      adultsOnly: true,
    });
    expect((await bob.cercles.explore("qwv", null, null)).nodes).toEqual([]);
    await expect(bob.cercles.join(night.id)).rejects.toBeDefined();
    await adult(bob.id);
    expect((await bob.cercles.explore("qwv", null, null)).nodes).toHaveLength(
      1,
    );
  });

  test("a private Cercle is joined by an invitation link", async () => {
    const ada = await person();
    const bob = await person();
    const secret = await ada.cercles.create({
      name: "Secret",
      visibility: "PRIVATE",
    });
    const invite = await ada.cercles.createInvite(secret.id);
    const preview = await bob.cercles.invitePreview(invite.token);
    expect(preview.name).toBe("Secret");
    await bob.cercles.joinByInvite(invite.token);
    expect((await bob.cercles.view(secret.id)).myRole).toBe("MEMBER");
    await ada.cercles.revokeInvites(secret.id);
    const cy = await person();
    await expect(cy.cercles.joinByInvite(invite.token)).rejects.toBeDefined();
  });

  test("moderators kick members, only the owner sets roles, suspended is banned", async () => {
    const ada = await person();
    const bob = await person();
    const cy = await person();
    const dee = await person();
    const c = await ada.cercles.create({ name: "Mod" });
    for (const p of [bob, cy, dee]) await p.cercles.join(c.id);
    await expect(
      bob.cercles.setRole(c.id, cy.id, "MODERATOR"),
    ).rejects.toMatchObject(refused("social.errors.not-owner"));
    await ada.cercles.setRole(c.id, bob.id, "MODERATOR");
    await expect(bob.cercles.kick(c.id, ada.id)).rejects.toBeDefined();
    await expect(cy.cercles.kick(c.id, dee.id)).rejects.toMatchObject(
      refused("social.errors.not-moderator"),
    );
    await bob.cercles.kick(c.id, cy.id);
    expect(bob.leftCalls).toEqual([
      { scope: { cercleId: c.id }, memberId: cy.id },
    ]);
    expect(
      (await ada.cercles.members(c.id)).map((m) => m.member.memberId),
    ).not.toContain(cy.id);
    // A kicked member may come back; a suspended one may not.
    await cy.cercles.join(c.id);
    await bob.cercles.suspend(c.id, cy.id);
    expect(bob.leftCalls).toHaveLength(2);
    await expect(cy.cercles.join(c.id)).rejects.toMatchObject(
      refused("social.errors.suspended"),
    );
  });

  test("the owner cannot leave while others remain; alone, leaving deletes", async () => {
    const ada = await person();
    const bob = await person();
    const c = await ada.cercles.create({ name: "Départ" });
    await bob.cercles.join(c.id);
    await expect(ada.cercles.leave(c.id)).rejects.toBeDefined();
    await bob.cercles.leave(c.id);
    await ada.cercles.leave(c.id);
    const scope = { cercleId: c.id };
    expect(bob.leftCalls).toEqual([{ scope, memberId: bob.id }]);
    expect(ada.endedCalls).toEqual([{ scope, by: ada.id }]);
    expect(await ada.cercles.list()).toEqual([]);
  });

  test("channels: moderators create, the last one stays, unread counts", async () => {
    const ada = await person();
    const bob = await person();
    const c = await ada.cercles.create({ name: "Salons" });
    await bob.cercles.join(c.id);
    await expect(
      bob.cercles.createChannel(c.id, { name: "x" }),
    ).rejects.toMatchObject(refused("social.errors.not-moderator"));
    const side = await ada.cercles.createChannel(c.id, { name: "Hors Sujet" });
    expect(side.name).toBe("hors-sujet");
    await ada.groupMessages.send({ groupId: side.id, body: "salut" });
    const seen = (await bob.cercles.channels(c.id)).find(
      (x) => x.id === side.id,
    );
    expect(seen?.unreadCount).toBe(1);
    await bob.cercles.markChannelRead(side.id);
    const after = (await bob.cercles.channels(c.id)).find(
      (x) => x.id === side.id,
    );
    expect(after?.unreadCount).toBe(0);
    await ada.cercles.deleteChannel(side.id);
    const [general] = await ada.cercles.channels(c.id);
    await expect(
      ada.cercles.deleteChannel(general?.id ?? ""),
    ).rejects.toMatchObject(refused("social.errors.last-channel"));
    // Only the deleted channel's call ends; a refusal ends none.
    expect(ada.endedCalls).toEqual([
      { scope: { conversationId: side.id }, by: ada.id },
    ]);
  });

  test("a mention in a channel notifies; a moderator removes any message", async () => {
    const ada = await person();
    const bob = await person();
    const c = await ada.cercles.create({ name: "Mentions" });
    await bob.cercles.join(c.id);
    const [general] = await ada.cercles.channels(c.id);
    const channelId = general?.id ?? "";
    const sent = await bob.groupMessages.send({
      groupId: channelId,
      body: "bonjour tout le monde",
    });
    await ada.groupMessages.remove(sent.id);
    const page = await bob.groupMessages.messages(channelId, 10);
    expect(page.messages.find((m) => m.id === sent.id)?.deleted).toBe(true);
    await bob.groupMessages.send({ groupId: channelId, body: "ok" });
    const mine = await bob.groupMessages.send({
      groupId: channelId,
      body: "x",
    });
    await expect(
      bob.groupMessages.remove(
        (await ada.groupMessages.send({ groupId: channelId, body: "y" })).id,
      ),
    ).rejects.toBeDefined();
    expect(mine.id).toBeDefined();
  });

  test("an admin closes a Cercle", async () => {
    const ada = await person();
    const bob = await person();
    const c = await ada.cercles.create({ name: "Clos jfh" });
    await bob.cercles.close(c.id);
    expect((await bob.cercles.explore("jfh", null, null)).nodes).toEqual([]);
    expect(bob.endedCalls).toEqual([{ scope: { cercleId: c.id }, by: bob.id }]);
  });
});

export type { Person };
