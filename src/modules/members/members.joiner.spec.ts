import { expect, test } from "bun:test";
import { appMongo, databaseOf } from "../../config/db";
import { memberJoiner, memberProfiler, memberRenamer } from "./members.joiner";

test("joining records the member by the account's id, lowercased and idempotent", async () => {
  const join = memberJoiner(appMongo);
  const userId = Bun.randomUUIDv7();
  const joined = {
    userId,
    email: "Join.Er@Ruxia.Test",
    name: "Joiner",
    locale: "en",
  } as const;
  await join(joined);
  await join({ ...joined, name: "Joiner Again" });
  const rows = await appMongo.db.members.find({ _id: userId }).toArray();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    email: "join.er@ruxia.test",
    name: "Joiner Again",
    locale: "en",
    disabledAt: null,
  });
});

test("renaming changes the name alone, stamped by the member", async () => {
  const userId = Bun.randomUUIDv7();
  await memberJoiner(appMongo)({
    userId,
    email: "rename@ruxia.test",
    name: "Before",
    locale: "fr",
  });
  await memberRenamer(appMongo)(userId, "After");
  const row = await appMongo.db.members.findOne({ _id: userId });
  expect(row).toMatchObject({
    name: "After",
    email: "rename@ruxia.test",
    updatedBy: userId,
  });
});

test("the profile follows Clavix: name, names and picture, stamped by the member", async () => {
  const userId = Bun.randomUUIDv7();
  await memberJoiner(appMongo)({
    userId,
    email: "profile@ruxia.test",
    name: "Before",
    locale: "fr",
  });
  const profile = memberProfiler(appMongo);
  expect(
    await profile(userId, {
      name: "Ada Lovelace",
      givenName: "Ada",
      familyName: "Lovelace",
      picture: "https://id.example.test/p/1.png",
    }),
  ).toBe(true);
  expect(await appMongo.db.members.findOne({ _id: userId })).toMatchObject({
    name: "Ada Lovelace",
    givenName: "Ada",
    familyName: "Lovelace",
    picture: "https://id.example.test/p/1.png",
    locale: "fr",
    updatedBy: userId,
  });
  await profile(userId, {
    name: null,
    givenName: "Ada",
    familyName: "Lovelace",
    picture: null,
  });
  expect(await appMongo.db.members.findOne({ _id: userId })).toMatchObject({
    name: "Ada Lovelace",
    picture: null,
  });
});

test("a profile of an unknown or re-keyed id changes nothing", async () => {
  const profile = memberProfiler(appMongo);
  const empty = { name: "X", givenName: null, familyName: null, picture: null };
  expect(await profile(Bun.randomUUIDv7(), empty)).toBe(false);
  const moved = Bun.randomUUIDv7();
  await memberJoiner(appMongo)({
    userId: moved,
    email: `${moved}@ruxia.test`,
    name: "Old",
    locale: "fr",
  });
  await databaseOf(appMongo)
    .collection("members")
    .updateOne(
      { _id: moved as never },
      { $set: { movedTo: Bun.randomUUIDv7() } },
    );
  expect(await profile(moved, empty)).toBe(false);
  expect((await appMongo.db.members.findOne({ _id: moved }))?.name).toBe("Old");
  // Leaves no re-keyed document behind for the specs that count members.
  await databaseOf(appMongo)
    .collection("members")
    .deleteOne({ _id: moved as never });
});
