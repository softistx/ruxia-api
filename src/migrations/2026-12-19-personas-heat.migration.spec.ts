import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { id, personasHeat } from "./2026-12-19-personas-heat.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const personas = () => db.collection("personas");

describe(id, () => {
  test("up gives an old persona heat null and keeps a set one", async () => {
    await personas().insertMany([
      { _id: "old" as never, name: "a" },
      { _id: "set" as never, name: "b", heat: "hot" },
    ]);
    await migrate(db, [personasHeat]);
    const old = await personas().findOne({ _id: "old" as never });
    expect(old && "heat" in old).toBe(true);
    expect(old?.["heat"]).toBeNull();
    expect(
      (await personas().findOne({ _id: "set" as never }))?.["heat"],
    ).toBe("hot");
  });
});
