import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import {
  conversationsScenario,
  id,
} from "./2026-12-11-conversations-scenario.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const conversations = () => db.collection("conversations");

describe(id, () => {
  test("up gives an old conversation scenario null and keeps a set one", async () => {
    await conversations().insertMany([
      { _id: "old" as never, title: "a" },
      { _id: "set" as never, title: "b", scenario: "A harbour." },
    ]);
    await migrate(db, [conversationsScenario]);
    expect(
      (await conversations().findOne({ _id: "old" as never }))?.["scenario"],
    ).toBeNull();
    expect(
      (await conversations().findOne({ _id: "set" as never }))?.["scenario"],
    ).toBe("A harbour.");
  });
});
