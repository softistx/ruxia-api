import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { id, personasRoleplay } from "./2026-12-12-personas-roleplay.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const personas = () => db.collection("personas");

describe(id, () => {
  test("up gives an old persona roleplay false and keeps a set one", async () => {
    await personas().insertMany([
      { _id: "old" as never, name: "a" },
      { _id: "set" as never, name: "b", roleplay: true },
    ]);
    await migrate(db, [personasRoleplay]);
    expect(
      (await personas().findOne({ _id: "old" as never }))?.["roleplay"],
    ).toBe(false);
    expect(
      (await personas().findOne({ _id: "set" as never }))?.["roleplay"],
    ).toBe(true);
  });
});
