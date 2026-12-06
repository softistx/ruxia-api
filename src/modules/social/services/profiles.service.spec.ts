import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();

afterAll(clearSocial);

describe("ProfilesService", () => {
  test("has no profile until a pseudo is chosen, then answers it", async () => {
    const ada = await personOf(kit);
    expect(await ada.profiles.mine()).toBeNull();
    const handle = uniqueHandle();
    const mine = await ada.profiles.set(handle.toUpperCase(), " hello ");
    expect(mine).toMatchObject({
      handle,
      bio: "hello",
      relationship: "SELF",
      handleChangeableAt: null,
    });
  });

  test("answers a taken pseudo as 409 handle-taken", async () => {
    const handle = uniqueHandle();
    const ada = await personOf(kit, { handle });
    const bob = await personOf(kit, { name: "Bob" });
    await expect(bob.profiles.set(handle, null)).rejects.toMatchObject(
      refused("social.errors.handle-taken"),
    );
    expect(await bob.profiles.available(handle)).toBe(false);
    expect(await ada.profiles.available(handle)).toBe(true);
  });

  test("refuses a malformed pseudo and a long bio", async () => {
    const ada = await personOf(kit);
    await expect(ada.profiles.set("no way", null)).rejects.toMatchObject(
      refused("validation.errors.invalid-input"),
    );
    await expect(
      ada.profiles.set(uniqueHandle(), "x".repeat(161)),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
  });

  test("lets the pseudo change once per 30 days, the bio at any time", async () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const ada = await personOf(kit, { handle: uniqueHandle(), now: () => now });
    const first = (await ada.profiles.mine())?.handle ?? "";
    await ada.profiles.set(first, "new bio");
    const second = uniqueHandle();
    await ada.profiles.set(second, null);
    now = new Date("2026-12-10T00:00:00Z");
    await expect(ada.profiles.set(uniqueHandle(), null)).rejects.toMatchObject(
      refused("social.errors.handle-too-soon"),
    );
    expect((await ada.profiles.mine())?.handleChangeableAt).not.toBeNull();
    now = new Date("2027-01-05T00:00:00Z");
    const third = uniqueHandle();
    expect((await ada.profiles.set(third, null)).handle).toBe(third);
  });

  test("suggests a free pseudo from the name", async () => {
    const ada = await personOf(kit, { name: "Zelda" });
    const suggested = await ada.profiles.suggested();
    expect(suggested.startsWith("zelda")).toBe(true);
    expect(await ada.profiles.available(suggested)).toBe(true);
  });

  test("finds a member by pseudo, and hides a blocked pair", async () => {
    const ada = await personOf(kit, { handle: uniqueHandle() });
    const bobHandle = uniqueHandle();
    const bob = await personOf(kit, { name: "Bob", handle: bobHandle });
    expect(await ada.profiles.byHandle(`@${bobHandle}`)).toMatchObject({
      handle: bobHandle,
      relationship: "NONE",
    });
    await expect(ada.profiles.byHandle("nobody_here")).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    await bob.blocks.block(ada.id);
    await expect(ada.profiles.byHandle(bobHandle)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
  });
});
