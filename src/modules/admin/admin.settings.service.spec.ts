import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearBudgets } from "~/budgets";
import { memberOf } from "~/conversations";
import { appMongo } from "../../config/db";
import { TeamDefaults } from "./admin.defaults";

const refused = (code: string) => ({ extensions: { code } });
const ids = ["spec-admin:on", "spec-admin:off"];

afterAll(() => appMongo.db.models.raw.deleteMany({ _id: { $in: ids } }));
await appMongo.db.models.createMany(
  ids.map((_id) => ({
    _id,
    provider: "ollama" as const,
    providerModel: `${_id.slice(11)}:1`,
    label: _id,
    capabilities: ["vision" as const],
    contextWindow: 32_768,
    enabled: _id.endsWith("on"),
  })),
);

afterAll(async () => {
  await appMongo.db.adminSettings.raw.deleteMany({});
  await clearBudgets();
});

beforeEach(async () => {
  await appMongo.db.adminSettings.raw.deleteMany({});
  await clearBudgets();
});

describe("AdminSettingsService", () => {
  test("sets the invitation quota, 5 by default", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    expect((await zoe.adminSettings.get()).invitationQuota).toBe(5);
    expect(
      await zoe.adminSettings.update({ invitationQuota: 0 }),
    ).toMatchObject({ invitationQuota: 0 });
    expect((await zoe.adminSettings.get()).invitationQuota).toBe(0);
  });

  test("answers the defaults until set, the budget's included", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    expect(await zoe.adminSettings.get()).toEqual({
      defaultMonthlyUsd: 20,
      defaultModelId: null,
      personaGeneratorModelId: null,
      allowMaturePersonas: true,
      purgeDelayDays: 30,
      invitationQuota: 5,
      cercleQuota: 3,
    });
    await zoe.budgets.setDefault(35);
    expect((await zoe.adminSettings.get()).defaultMonthlyUsd).toBe(35);
  });

  test("changes the model and the delay, each on its own, and clears the model", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    expect(
      await zoe.adminSettings.update({ defaultModelId: "spec-admin:on" }),
    ).toMatchObject({ defaultModelId: "spec-admin:on", purgeDelayDays: 30 });
    expect(
      await zoe.adminSettings.update({ purgeDelayDays: 90 }),
    ).toMatchObject({ defaultModelId: "spec-admin:on", purgeDelayDays: 90 });
    expect(
      await zoe.adminSettings.update({ defaultModelId: null }),
    ).toMatchObject({ defaultModelId: null, purgeDelayDays: 90 });
    expect(await zoe.adminSettings.update({})).toMatchObject({
      purgeDelayDays: 90,
    });
  });

  test("the mature-persona switch is on until an administrator forbids it, and TeamDefaults reads it", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    expect((await zoe.adminSettings.get()).allowMaturePersonas).toBe(true);
    expect(await new TeamDefaults(appMongo).allowMaturePersonas()).toBe(true);
    // A first save of another setting keeps them allowed.
    await zoe.adminSettings.update({ purgeDelayDays: 90 });
    expect(await new TeamDefaults(appMongo).allowMaturePersonas()).toBe(true);
    expect(
      await zoe.adminSettings.update({ allowMaturePersonas: false }),
    ).toMatchObject({ allowMaturePersonas: false, purgeDelayDays: 90 });
    expect(await new TeamDefaults(appMongo).allowMaturePersonas()).toBe(false);
    await zoe.adminSettings.update({ allowMaturePersonas: true });
    expect(await new TeamDefaults(appMongo).allowMaturePersonas()).toBe(true);
  });

  test("the default model is an enabled model of the catalogue", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    await expect(
      zoe.adminSettings.update({ defaultModelId: "spec-admin:off" }),
    ).rejects.toMatchObject(refused("models.errors.disabled"));
    await expect(
      zoe.adminSettings.update({ defaultModelId: "nope" }),
    ).rejects.toMatchObject(refused("models.errors.not-found"));
    expect((await zoe.adminSettings.get()).defaultModelId).toBeNull();
  });
});
