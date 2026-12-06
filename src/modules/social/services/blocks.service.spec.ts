import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();

afterAll(clearSocial);

describe("BlocksService", () => {
  test("blocking ends the friendship and the pending requests", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bobHandle = uniqueHandle();
    const bob = await personOf(kit, { name: "Bob", handle: bobHandle });
    await ada.friends.befriend(ada.id, bob.id);
    const card = await ada.blocks.block(bob.id);
    expect(card.relationship).toBe("BLOCKED");
    expect((await ada.friends.list({})).edges).toEqual([]);
    expect((await ada.blocks.list()).map((c) => c.memberId)).toEqual([bob.id]);

    const cy = await personOf(kit, { name: "Cy", handle: uniqueHandle() });
    await cy.friends.request(bobHandle);
    await bob.blocks.block(cy.id);
    expect(await bob.friends.requests("INCOMING")).toEqual([]);
  });

  test("a blocked pair cannot ask each other, answered as not found", async () => {
    const ah = uniqueHandle();
    const bh = uniqueHandle();
    const ada = await personOf(kit, { handle: ah });
    const bob = await personOf(kit, { name: "Bob", handle: bh });
    await ada.blocks.block(bob.id);
    await expect(ada.friends.request(bh)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    await expect(bob.friends.request(ah)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
  });

  test("unblocking lets them meet again; a member who does not exist is not found", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    await ada.blocks.block(bob.id);
    expect(await ada.blocks.unblock(bob.id)).toBe(bob.id);
    expect(await ada.blocks.list()).toEqual([]);
    await expect(ada.blocks.block(ada.id)).rejects.toMatchObject(
      refused("social.errors.self"),
    );
    await expect(ada.blocks.block("ghost")).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
  });
});
