import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import en from "./2026-12-14-mature-gate-errors/translations.en.json";
import fr from "./2026-12-14-mature-gate-errors/translations.fr.json";
import {
  id,
  matureGateErrors,
} from "./2026-12-14-mature-gate-errors.migration";
import { migrations } from "./index";

const list = migrations.slice(0, migrations.indexOf(matureGateErrors) + 1);
const before = list.at(-2);

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const rows = () => db.collection<{ _id: string }>("translations");

describe(id, () => {
  test("French and English name the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up adds the texts in both languages", async () => {
    await migrate(db, list);
    expect(
      await rows().findOne({ _id: "conversations.errors.model-play-mode" }),
    ).toMatchObject({
      texts: {
        fr: fr["conversations.errors.model-play-mode"],
        en: en["conversations.errors.model-play-mode"],
      },
    });
  });

  test("down removes only its own texts", async () => {
    await migrate(db, list);
    const total = await rows().countDocuments();
    await rollback(db, list, { to: before?.id as string });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
