import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import {
  id,
  membersClavixProfile,
} from "./2026-12-06-members-clavix-profile.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
});

const members = () => db.collection("members");

describe(id, () => {
  test("unsets the stored name and photo, and keeps the rest", async () => {
    await members().insertOne({
      _id: "m" as never,
      email: "m@ruxia.test",
      locale: "fr",
      name: "Ada",
      givenName: "Ada",
      familyName: "Lovelace",
      picture: "https://id.example.test/p/1.png",
      avatarKey: null,
      settings: { pushPreviews: true },
    });
    await members().insertOne({ _id: "n" as never, email: "n@ruxia.test" });
    await migrate(db, [membersClavixProfile]);
    const row = await members().findOne({ _id: "m" as never });
    for (const field of [
      "name",
      "givenName",
      "familyName",
      "picture",
      "avatarKey",
    ])
      expect(row).not.toHaveProperty(field);
    expect(row).toMatchObject({
      email: "m@ruxia.test",
      locale: "fr",
      settings: { pushPreviews: true },
    });
    expect(await members().findOne({ _id: "n" as never })).toMatchObject({
      email: "n@ruxia.test",
    });
  });

  test("running it twice changes nothing", async () => {
    await members().insertOne({ _id: "m" as never, name: "Ada", email: "e" });
    await migrate(db, [membersClavixProfile]);
    const once = await members().findOne({ _id: "m" as never });
    await membersClavixProfile.up({ db, session: undefined } as never);
    expect(await members().findOne({ _id: "m" as never })).toEqual(once);
  });
});
