import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import { type Db, ObjectId } from "mongodb";
import { appMongo } from "../config/db";
import { id, refocusDelete } from "./2027-01-02-refocus-delete.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const count = (name: string, filter = {}) =>
  db.collection(name).countDocuments(filter);

const companion = new ObjectId();
const assistant = new ObjectId();
const companionChat = new ObjectId();
const assistantChat = new ObjectId();

const seed = async () => {
  await db.collection("personas").insertMany([
    { _id: companion, type: "companion", mature: true },
    { _id: assistant, type: "assistant", mature: true },
  ]);
  await db.collection("conversations").insertMany([
    { _id: companionChat, personaId: companion },
    { _id: assistantChat, personaId: assistant },
  ]);
  await db
    .collection("messages")
    .insertMany([
      { conversationId: companionChat },
      { conversationId: assistantChat },
    ]);
  await db.collection("attachments").insertMany([
    { conversationId: companionChat, kind: "image" },
    { conversationId: assistantChat, kind: "audio" },
    { conversationId: assistantChat, kind: "pdf" },
  ]);
  await db
    .collection("memoryItems")
    .insertMany([{ personaId: companion }, { personaId: assistant }]);
  await db.collection("personaNicknames").insertOne({ personaId: companion });
  await db.collection("groups").insertMany([
    {
      _id: "adult-group" as never,
      adultsOnly: true,
      personas: [{ personaId: String(assistant) }],
    },
    {
      _id: "plain-group" as never,
      adultsOnly: false,
      personas: [
        { personaId: String(companion) },
        { personaId: String(assistant) },
      ],
    },
  ]);
  await db.collection("cercles").insertMany([
    { _id: "adult-cercle" as never, adultsOnly: true },
    { _id: "plain-cercle" as never, adultsOnly: false },
  ]);
  await db.collection("cercleChannels").insertMany([
    { _id: "adult-channel" as never, cercleId: "adult-cercle" },
    { _id: "plain-channel" as never, cercleId: "plain-cercle" },
  ]);
  await db
    .collection("directMessages")
    .insertMany([
      { conversationId: "adult-group" },
      { conversationId: "adult-channel" },
      { conversationId: "plain-group" },
      { conversationId: "plain-channel" },
    ]);
  await db.collection("generations").insertOne({ title: "x" });
  await db.collection("generationTemplates").insertOne({ title: "y" });
};

describe(id, () => {
  test("deletes the companions with their conversations and data", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    expect(await count("personas")).toBe(1);
    expect(await count("conversations")).toBe(1);
    expect(await count("messages")).toBe(1);
    expect(await count("memoryItems")).toBe(1);
    expect(await count("personaNicknames")).toBe(0);
  });

  test("deletes the audio attachments and those of the companions", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    expect(await count("attachments")).toBe(1);
    expect(await count("attachments", { kind: "pdf" })).toBe(1);
  });

  test("pulls the companion from the guests of the groups left", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    const group = await db
      .collection("groups")
      .findOne({ _id: "plain-group" as never });
    expect(group?.["personas"]).toEqual([{ personaId: String(assistant) }]);
  });

  test("deletes the 18+ groups and Cercles with channels and messages", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    expect(await count("groups")).toBe(1);
    expect(await count("cercles")).toBe(1);
    expect(await count("cercleChannels")).toBe(1);
    expect(await count("directMessages")).toBe(2);
    expect(await count("directMessages", { conversationId: /^adult/ })).toBe(0);
  });

  test("unsets mature on the personas left", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    const left = await db.collection("personas").findOne({ _id: assistant });
    expect(left).not.toHaveProperty("mature");
  });

  test("unsets the legacy unfiltered and usage on every model", async () => {
    await db
      .collection("models")
      .insertOne({ _id: "m" as never, unfiltered: true, usage: "companion" });
    await migrate(db, [refocusDelete]);
    const model = await db.collection("models").findOne({ _id: "m" as never });
    expect(model).not.toHaveProperty("unfiltered");
    expect(model).not.toHaveProperty("usage");
  });

  test("drops the generations collections, absent or not", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    const names = (await db.listCollections().toArray()).map((c) => c.name);
    expect(names).not.toContain("generations");
    expect(names).not.toContain("generationTemplates");
    await db.dropDatabase();
    await migrate(db, [refocusDelete]);
    expect(await count("personas")).toBe(0);
  });

  test("down restores nothing and leaves the data as it is", async () => {
    await seed();
    await migrate(db, [refocusDelete]);
    await rollback(db, [refocusDelete], { to: id });
    expect(await count("personas")).toBe(1);
  });
});
