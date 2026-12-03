import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import { id, memoryKind } from "./2026-12-15-memory-kind.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const items = () => db.collection("memoryItems");

describe(id, () => {
  test("up gives an old item the kind fact and keeps a set one", async () => {
    await items().insertMany([
      { _id: "old" as never, text: "a" },
      { _id: "set" as never, text: "b", kind: "moment" },
    ]);
    await migrate(db, [memoryKind]);
    const facts = await items().find({ kind: "fact" }).toArray();
    expect(facts.map((item) => String(item._id))).toEqual(["old"]);
    const moments = await items().find({ kind: "moment" }).toArray();
    expect(moments.map((item) => String(item._id))).toEqual(["set"]);
  });
});
