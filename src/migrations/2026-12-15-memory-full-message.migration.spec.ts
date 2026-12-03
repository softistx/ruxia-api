import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import before from "./2026-11-30-memory-errors/translations.en.json";
import en from "./2026-12-15-memory-full-message/translations.en.json";
import fr from "./2026-12-15-memory-full-message/translations.fr.json";
import {
  id,
  memoryFullMessage,
} from "./2026-12-15-memory-full-message.migration";
import { migrations } from "./index";

const list = migrations.slice(0, migrations.indexOf(memoryFullMessage) + 1);
const earlier = list.at(-2);

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const full = () =>
  db
    .collection<{ _id: string }>("translations")
    .findOne({ _id: "memory.errors.full" });

describe(id, () => {
  test("French and English name the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up rewrites the English text to entries", async () => {
    await migrate(db, list);
    expect(await full()).toMatchObject({
      texts: { fr: fr["memory.errors.full"], en: en["memory.errors.full"] },
    });
    expect(en["memory.errors.full"]).toContain("entries");
  });

  test("down puts the 2026-11-30 text back", async () => {
    await migrate(db, list);
    await rollback(db, list, { to: earlier?.id as string });
    expect(await full()).toMatchObject({
      texts: { en: before["memory.errors.full"] },
    });
  });
});
