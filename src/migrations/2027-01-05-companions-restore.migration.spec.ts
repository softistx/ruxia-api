import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import {
  companionsRestore,
  revived,
} from "./2027-01-05-companions-restore.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const translation = (key: string) =>
  db
    .collection<{ _id: string; retiredAt?: Date | null }>("translations")
    .findOne({
      _id: key,
    });

describe("2027-01-05-companions-restore", () => {
  test("revives the retired companion texts, adds not-found, and keeps generations retired", async () => {
    const now = new Date();
    await db.collection<{ _id: string }>("translations").insertMany(
      [...revived, "generations.errors.not-found"].map((key) => ({
        _id: key,
        retiredAt: now,
        retiredBy: "2027-01-02-refocus-delete",
      })),
    );
    await migrate(db, [companionsRestore]);
    const key = revived[0];
    if (key === undefined) throw new Error("nothing revived");
    expect((await translation(key))?.retiredAt ?? null).toBeNull();
    expect(await translation("auth.errors.not-found")).not.toBeNull();
    expect(
      (await translation("generations.errors.not-found"))?.retiredAt,
    ).toBeTruthy();
  });

  test("rolling back retires the revived texts again", async () => {
    const now = new Date();
    const key = revived[0];
    if (key === undefined) throw new Error("nothing revived");
    await db
      .collection<{ _id: string }>("translations")
      .insertOne({ _id: key, retiredAt: now } as never);
    await migrate(db, [companionsRestore]);
    await rollback(db, [companionsRestore]);
    expect((await translation(key))?.retiredAt).toBeTruthy();
  });
});
