import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { modelsSamplers } from "./2026-12-25-models-samplers.migration";
import en from "./2026-12-27-relationship/translations.en.json";
import fr from "./2026-12-27-relationship/translations.fr.json";
import { id, relationship } from "./2026-12-27-relationship.migration";
import { migrations } from "./index";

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

  test("up backfills the fields and keeps the ones already set", async () => {
    await db.collection("personas").insertMany([
      { _id: "old" as never, name: "a" },
      {
        _id: "set" as never,
        name: "b",
        relationshipStart: "closeness",
        relationshipEvolves: true,
      },
    ]);
    await db
      .collection("conversations")
      .insertOne({ _id: "c" as never, title: null });
    await migrate(db, [relationship]);
    expect(
      await db.collection("personas").findOne({ _id: "old" as never }),
    ).toMatchObject({
      relationshipStart: "meeting",
      relationshipEvolves: false,
    });
    expect(
      await db.collection("personas").findOne({ _id: "set" as never }),
    ).toMatchObject({
      relationshipStart: "closeness",
      relationshipEvolves: true,
    });
    const conversation = await db
      .collection("conversations")
      .findOne({ _id: "c" as never });
    expect(conversation?.["relationship"]).toBeNull();
  });

  test("up adds the texts in both languages", async () => {
    await migrate(db, migrations);
    for (const key of Object.keys(fr) as (keyof typeof fr)[]) {
      expect(await rows().findOne({ _id: key })).toMatchObject({
        texts: { fr: fr[key], en: en[key] },
      });
    }
  });

  test("down removes only its own text", async () => {
    await migrate(db, migrations);
    await rollback(db, migrations, { to: id });
    const total = await rows().countDocuments();
    await rollback(db, migrations, { to: modelsSamplers.id });
    expect(await rows().countDocuments()).toBe(total - Object.keys(fr).length);
  });
});
