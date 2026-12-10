import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../../config/db";
import { PictureAccess } from "./picture-access.service";

const kit = authApp();
const access = new PictureAccess(appMongo);
const member = (id: string) => ({ id, role: "member" as const });

afterAll(clearSocial);

describe("PictureAccess", () => {
  test("a member sees their own picture, a stranger's is refused", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    expect(await access.mayView(member(ada.id), ada.id)).toBe(true);
    expect(await access.mayView(member(ada.id), bob.id)).toBe(false);
    expect(await access.mayView({ id: ada.id, role: null }, ada.id)).toBe(
      false,
    );
  });

  test("a friend and the other side of a direct conversation see it", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    await ada.friends.befriend(ada.id, bob.id);
    expect(await access.mayView(member(ada.id), bob.id)).toBe(true);
    expect(await access.mayView(member(bob.id), ada.id)).toBe(true);
    await ada.direct.open(bob.id);
    await ada.friends.remove(bob.id);
    // The friendship ended, the conversation stays: the picture stays too.
    expect(await access.mayView(member(ada.id), bob.id)).toBe(true);
  });

  test("members of a shared group see each other, a block hides both ways", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    const cy = await personOf(kit, { name: "Cy", handle: uniqueHandle() });
    await ada.friends.befriend(ada.id, bob.id);
    await ada.friends.befriend(ada.id, cy.id);
    await ada.groups.create({ name: "Trio", memberIds: [bob.id, cy.id] });
    expect(await access.mayView(member(bob.id), cy.id)).toBe(true);
    await bob.blocks.block(cy.id);
    expect(await access.mayView(member(bob.id), cy.id)).toBe(false);
    expect(await access.mayView(member(cy.id), bob.id)).toBe(false);
  });

  test("an administrator sees every member's picture", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bob = await personOf(kit, { name: "Bob", handle: uniqueHandle() });
    expect(await access.mayView({ id: ada.id, role: "admin" }, bob.id)).toBe(
      true,
    );
  });
});
