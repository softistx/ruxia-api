import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import {
  conversationsDeletedPersonas,
  id,
} from "./2026-12-23-conversations-deleted-personas.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const conversations = () => db.collection("conversations");
const at = new Date("2026-12-01T10:00:00Z");
const own = new Date("2026-11-20T10:00:00Z");

describe(id, () => {
  test("up deletes the conversations of a deleted persona only, once", async () => {
    await db.collection("personas").insertMany([
      { _id: "gone" as never, deletedAt: at },
      { _id: "live" as never, deletedAt: null },
    ]);
    await conversations().insertMany([
      { _id: "a" as never, personaId: "gone", deletedAt: null },
      { _id: "b" as never, personaId: "gone", deletedAt: own },
      { _id: "c" as never, personaId: "live", deletedAt: null },
    ]);
    await migrate(db, [conversationsDeletedPersonas]);
    const read = async (key: string) =>
      (await conversations().findOne({ _id: key as never }))?.["deletedAt"];
    expect(read("a")).resolves.toEqual(at);
    expect(read("b")).resolves.toEqual(own);
    expect(read("c")).resolves.toBeNull();
    await migrate(db, [conversationsDeletedPersonas]);
    expect(read("a")).resolves.toEqual(at);
  });
});
