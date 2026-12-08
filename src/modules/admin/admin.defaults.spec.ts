import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { appMongo } from "../../config/db";
import { TeamDefaults } from "./admin.defaults";

const defaults = new TeamDefaults(appMongo);
const day = 24 * 60 * 60 * 1000;

afterAll(() => appMongo.db.adminSettings.raw.deleteMany({}));

beforeEach(async () => {
  await appMongo.db.adminSettings.raw.deleteMany({});
});

describe("TeamDefaults", () => {
  test("answers the defaults while nothing was saved", async () => {
    expect(await defaults.defaultModelId()).toBeNull();
    expect(await defaults.restoreWindowMs()).toBe(30 * day);
    // Mature personas are allowed until an administrator forbids them.
    expect(await defaults.allowMaturePersonas()).toBe(true);
  });

  test("answers what the administrators saved, read again each time", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    await zoe.adminSettings.update({ purgeDelayDays: 7 });
    await appMongo.db.adminSettings.raw.updateOne(
      { _id: "team" as never },
      { $set: { defaultModelId: "spec-admin:on" } },
    );
    expect(await defaults.defaultModelId()).toBe("spec-admin:on");
    expect(await defaults.restoreWindowMs()).toBe(7 * day);
    await zoe.adminSettings.update({ purgeDelayDays: 90 });
    expect(await defaults.restoreWindowMs()).toBe(90 * day);
  });
});
