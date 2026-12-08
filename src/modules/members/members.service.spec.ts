import { describe, expect, test } from "bun:test";
import { type AuthApp, authApp, signedInAccount } from "~/auth";
import { sessionViewer } from "~/execute";
import { setProfile, specProfiles } from "~/profiles";
import { appMongo, databaseOf } from "../../config/db";
import { rekeyUsers } from "../../migrations/2026-12-20-clavix-subs.migration";
import { MembersService } from "./members.service";

// janus's accounts live in the run's one database and specs do not clear
// them: a spec that needs "the only administrator" demotes the others first,
// through janus (no guard in the way).
async function onlyAdmin(kit: AuthApp, keep: string) {
  for (const id of await kit.auth.roles.holders("admin")) {
    if (id !== keep) await kit.auth.roles.setRole(id, "member");
  }
}

async function serviceOf(kit: AuthApp, token: string) {
  const viewer = await sessionViewer(kit, token);
  return new MembersService(appMongo, kit.auth, viewer, specProfiles);
}

const refused = (code: string) => ({ extensions: { code } });

describe("MembersService", () => {
  test("lists the members with their total and finds one", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    await signedInAccount(kit, { name: "Bea" });
    const service = await serviceOf(kit, admin.token);
    const page = await service.list({ first: 1 });
    expect(page.edges).toHaveLength(1);
    expect(page.totalCount).toBeGreaterThanOrEqual(2);
    expect((await service.find(admin.userId)).email).toBe(admin.email);
  });

  test("namesOf answers an id and a name per id asked, in order", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin", name: "Nora" });
    const service = await serviceOf(kit, admin.token);
    expect(await service.namesOf([admin.userId, "ghost"])).toEqual([
      { id: admin.userId, name: "Nora" },
      { id: "ghost", name: "" },
    ]);
  });

  test("names and photos are Clavix's, read live: a change there shows at once, and none is stored", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin", name: "Nora" });
    const service = await serviceOf(kit, admin.token);
    setProfile(admin.userId, {
      name: "Nora Renamed",
      picture: "https://id.example.test/p/9.png",
    });
    // A fresh service (one request): the name and the photo are the new ones.
    const again = await serviceOf(kit, admin.token);
    expect(await again.namesOf([admin.userId])).toEqual([
      { id: admin.userId, name: "Nora Renamed" },
    ]);
    expect(await again.picturesOf([admin.userId])).toEqual([
      { id: admin.userId, url: "https://id.example.test/p/9.png" },
    ]);
    expect(await service.nameOfViewer()).toBeString();
    const stored = await appMongo.db.members.findOne({ _id: admin.userId });
    expect(stored).not.toHaveProperty("name");
    expect(stored).not.toHaveProperty("picture");
  });

  test("a member Clavix cannot answer for is named by their address", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin", name: "Nora" });
    const service = await serviceOf(kit, admin.token);
    setProfile(admin.userId, { name: null });
    const [named] = await (await serviceOf(kit, admin.token)).namesOf([
      admin.userId,
    ]);
    expect(named?.name).toBe(
      (await appMongo.db.members.findOne({ _id: admin.userId }))?.email.split(
        "@",
      )[0],
    );
    expect(service).toBeDefined();
  });

  test("roster lists every member's id and name, and nothing else", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin", name: "Nora" });
    const bea = await signedInAccount(kit, { name: "Bea" });
    const service = await serviceOf(kit, admin.token);
    const roster = await service.roster();
    expect(roster).toContainEqual({ id: admin.userId, name: "Nora" });
    expect(roster).toContainEqual({ id: bea.userId, name: "Bea" });
    for (const line of roster) {
      expect(Object.keys(line).sort()).toEqual(["id", "name"]);
    }
    expect(roster).toHaveLength(await appMongo.db.members.count());
  });

  test("an unknown id is not-found and a foreign cursor is refused", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    const service = await serviceOf(kit, admin.token);
    await expect(service.find("nobody")).rejects.toMatchObject(
      refused("members.errors.not-found"),
    );
    await expect(
      service.list({ first: 5, after: "not-a-cursor" }),
    ).rejects.toMatchObject(refused("members.errors.invalid-cursor"));
  });

  test("the role is janus's: setRole moves it", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    const member = await signedInAccount(kit);
    const service = await serviceOf(kit, admin.token);
    await service.setRole(member.userId, "admin");
    expect(await service.roleOf(await service.find(member.userId))).toBe(
      "admin",
    );
    await service.setRole(member.userId, "member");
    expect(await service.roleOf(await service.find(member.userId))).toBe(
      "member",
    );
  });

  test("the last administrator cannot be demoted or disabled", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    await onlyAdmin(kit, admin.userId);
    const service = await serviceOf(kit, admin.token);
    await expect(service.setRole(admin.userId, "member")).rejects.toMatchObject(
      refused("members.errors.last-admin"),
    );
    await expect(service.disable(admin.userId)).rejects.toMatchObject(
      refused("members.errors.last-admin"),
    );
    expect(await service.roleOf(await service.find(admin.userId))).toBe(
      "admin",
    );
  });

  test("with a second administrator, one can be demoted", async () => {
    const kit = authApp();
    const first = await signedInAccount(kit, { role: "admin" });
    const second = await signedInAccount(kit, { role: "admin" });
    const service = await serviceOf(kit, first.token);
    await service.setRole(second.userId, "member");
    expect(await service.roleOf(await service.find(second.userId))).toBe(
      "member",
    );
  });

  test("disabling marks the account inactive and enabling restores it", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    const member = await signedInAccount(kit);
    const service = await serviceOf(kit, admin.token);
    const disabled = await service.disable(member.userId);
    expect(disabled.disabledAt).toBeInstanceOf(Date);
    expect((await kit.auth.accounts.user.get(member.userId)).active).toBe(
      false,
    );
    const enabled = await service.enable(member.userId);
    expect(enabled.disabledAt).toBeNull();
    expect((await kit.auth.accounts.user.get(member.userId)).active).toBe(true);
  });

  test("settings change only what the input names, and the language reaches janus", async () => {
    const kit = authApp();
    const member = await signedInAccount(kit);
    const service = await serviceOf(kit, member.token);
    const first = await service.updateSettings({
      pushPreviews: false,
      language: "EN",
    });
    expect(first.locale).toBe("en");
    expect(first.settings.pushPreviews).toBe(false);
    const second = await service.updateSettings({ voiceAutoPlay: true });
    expect(second.locale).toBe("en");
    expect(second.settings).toMatchObject({
      pushPreviews: false,
      voiceAutoPlay: true,
      defaultPersonaId: null,
      rememberWithoutAsking: false,
    });
    expect((await kit.auth.accounts.user.get(member.userId)).locale).toBe("en");
  });

  test("confirmAdult records the first confirmation once and never clears it", async () => {
    const kit = authApp();
    const bea = await signedInAccount(kit, { name: "Bea" });
    const service = await serviceOf(kit, bea.token);
    expect(await service.adultConfirmed()).toBe(false);
    const first = await service.confirmAdult();
    expect(first.adultConfirmedAt).toBeInstanceOf(Date);
    expect(await service.adultConfirmed()).toBe(true);
    expect((await service.confirmAdult()).adultConfirmedAt).toEqual(
      first.adultConfirmedAt as Date,
    );
    await service.updateSettings({ pushPreviews: false });
    expect(await service.adultConfirmed()).toBe(true);
  });

  test("single tenant: a member's settings are its own, an admin reads none of its data through them", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit, { name: "Ada" });
    const bea = await signedInAccount(kit, { name: "Bea" });
    const adaService = await serviceOf(kit, ada.token);
    const beaService = await serviceOf(kit, bea.token);
    await adaService.updateSettings({ rememberWithoutAsking: true });
    expect((await beaService.mine()).settings.rememberWithoutAsking).toBe(
      false,
    );
    expect((await adaService.mine())._id).toBe(ada.userId);
  });

  // janus keeps the id a member had before the move to Clavix: the role, the
  // sign-in switch and the last-administrator check go by it.
  test("a re-keyed member: the old id is not found, and the role, enable and the last admin go through the janus id", async () => {
    const kit = authApp();
    const admin = await signedInAccount(kit, { role: "admin" });
    const moved = await signedInAccount(kit, { role: "admin" });
    await onlyAdmin(kit, moved.userId);
    await kit.auth.roles.setRole(admin.userId, "admin");
    const sub = Bun.randomUUIDv7();
    await rekeyUsers(databaseOf(appMongo), [{ from: moved.userId, to: sub }]);
    const service = await serviceOf(kit, admin.token);

    await expect(service.find(moved.userId)).rejects.toMatchObject(
      refused("members.errors.not-found"),
    );
    for (const act of [
      () => service.setRole(moved.userId, "member"),
      () => service.disable(moved.userId),
      () => service.enable(moved.userId),
    ]) {
      await expect(act()).rejects.toMatchObject(
        refused("members.errors.not-found"),
      );
    }

    const member = await service.find(sub);
    expect(await service.roleOf(member)).toBe("admin");
    await service.setRole(sub, "member");
    expect(await service.roleOf(member)).toBe("member");
    expect(await kit.auth.roles.roleOf(moved.userId)).toBe("member");

    await service.disable(sub);
    expect((await kit.auth.accounts.findUser(moved.userId))?.active).toBe(
      false,
    );
    await service.enable(sub);
    expect((await kit.auth.accounts.findUser(moved.userId))?.active).toBe(true);

    // The one administrator left, re-keyed, cannot be demoted.
    const last = await signedInAccount(kit, { role: "admin" });
    await onlyAdmin(kit, last.userId);
    const lastSub = Bun.randomUUIDv7();
    await rekeyUsers(databaseOf(appMongo), [
      { from: last.userId, to: lastSub },
    ]);
    await expect(service.setRole(lastSub, "member")).rejects.toMatchObject(
      refused("members.errors.last-admin"),
    );
  });
});
