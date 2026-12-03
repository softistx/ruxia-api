import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { ObjectId } from "mongodb";
import { appMongo } from "../config/db";
import {
  conversationsCompanion,
  id,
} from "./2026-12-13-conversations-companion.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const conversations = () => db.collection("conversations");
const read = async (_id: string) =>
  (await conversations().findOne({ _id: _id as never }))?.["companion"];

describe(id, () => {
  test("up keeps the latest thread of each member active, retires the older live ones, leaves the deleted ones in the trash and leaves assistants", async () => {
    const mate = new ObjectId();
    const helper = new ObjectId();
    await db.collection("personas").insertMany([
      { _id: mate, type: "companion" },
      { _id: helper, type: "assistant" },
    ] as never[]);
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    await conversations().insertMany([
      { _id: "a-old", ownerId: "ada", personaId: mate, lastMessageAt: at(1) },
      { _id: "a-new", ownerId: "ada", personaId: mate, lastMessageAt: at(3) },
      { _id: "b-only", ownerId: "bob", personaId: mate, lastMessageAt: at(2) },
      {
        _id: "a-gone",
        ownerId: "ada",
        personaId: mate,
        lastMessageAt: at(9),
        deletedAt: at(10),
      },
      { _id: "h-1", ownerId: "ada", personaId: helper, lastMessageAt: at(1) },
      { _id: "h-2", ownerId: "ada", personaId: helper, lastMessageAt: at(2) },
    ] as never[]);
    await migrate(db, [conversationsCompanion]);
    expect(await read("a-old")).toBe("retired");
    expect(await read("a-new")).toBe("active");
    expect(await read("b-only")).toBe("active");
    expect(await read("a-gone")).toBeNull();
    expect(await read("h-1")).toBeNull();
    expect(await read("h-2")).toBeNull();
  });
});
