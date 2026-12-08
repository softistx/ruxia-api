import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import oldFr from "./2026-12-06-cercles-errors/translations.fr.json";
import en from "./2027-01-07-communities-wording/translations.en.json";
import fr from "./2027-01-07-communities-wording/translations.fr.json";
import {
  communitiesWording,
  id,
} from "./2027-01-07-communities-wording.migration";
import { migrations } from "./index";

const list = migrations.slice(0, migrations.indexOf(communitiesWording) + 1);
const before = list.at(-2);

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const rows = () => db.collection<{ _id: string }>("translations");

describe(id, () => {
  test("French and English name the keys the Cercles' errors had", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(oldFr).sort());
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up rewords the texts without the old word", async () => {
    await migrate(db, list);
    for (const key of Object.keys(fr) as (keyof typeof fr)[]) {
      const row = await rows().findOne({ _id: key });
      expect(row).toMatchObject({ texts: { fr: fr[key], en: en[key] } });
      expect(JSON.stringify(row)).not.toContain("Cercle");
    }
  });

  test("down puts the previous wording back and keeps the keys", async () => {
    await migrate(db, list);
    const total = await rows().countDocuments();
    await rollback(db, list, { to: before?.id as string });
    expect(await rows().countDocuments()).toBe(total);
    expect(
      await rows().findOne({ _id: "social.errors.not-owner" }),
    ).toMatchObject({
      texts: { fr: oldFr["social.errors.not-owner"] },
    });
  });
});
