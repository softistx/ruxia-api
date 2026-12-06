import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../../config/db";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();

afterAll(clearSocial);

describe("FriendLinksService", () => {
  test("a link makes its owner and whoever follows it friends", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    const link = await ada.links.create();
    expect(link.token.length).toBeGreaterThan(20);
    const card = await bob.links.accept(link.token);
    expect(card).toMatchObject({ memberId: ada.id, relationship: "FRIEND" });
    expect((await ada.friends.list({})).edges).toHaveLength(1);
  });

  test("stores only the hash of the token", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const link = await ada.links.create();
    const stored = await appMongo.db.friendLinks.findMany({
      filter: { memberId: ada.id },
    });
    expect(JSON.stringify(stored)).not.toContain(link.token);
  });

  test("refuses an unknown or expired link, oneself and a blocked owner", async () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const ada = await personOf(kit, {
      handle: uniqueHandle(),
      now: () => now,
    });
    const bob = await personOf(kit, {
      name: "Bob",
      handle: uniqueHandle(),
      now: () => now,
    });
    await expect(bob.links.accept("nope")).rejects.toMatchObject(
      refused("social.errors.invalid-link"),
    );
    const link = await ada.links.create();
    await expect(ada.links.accept(link.token)).rejects.toMatchObject(
      refused("social.errors.self"),
    );
    await ada.blocks.block(bob.id);
    await expect(bob.links.accept(link.token)).rejects.toMatchObject(
      refused("social.errors.invalid-link"),
    );
    await ada.blocks.unblock(bob.id);
    now = new Date("2026-12-09T00:00:00Z");
    await expect(bob.links.accept(link.token)).rejects.toMatchObject(
      refused("social.errors.invalid-link"),
    );
  });

  test("needs a profile to make a link", async () => {
    const eve = await personOf(kit, { name: "Eve" });
    await expect(eve.links.create()).rejects.toMatchObject(
      refused("social.errors.profile-required"),
    );
  });
});
