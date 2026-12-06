import { expect, test } from "bun:test";
import { appMongo } from "../../config/db";
import { memberJoiner } from "./members.joiner";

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
    locale: "en",
    disabledAt: null,
  });
});

test("a member keeps no name or photo: Clavix is their only place", async () => {
  const userId = Bun.randomUUIDv7();
  await memberJoiner(appMongo)({
    userId,
    email: "nocopy@ruxia.test",
    name: "Ada",
    locale: "fr",
  });
  const row = await appMongo.db.members.findOne({ _id: userId });
  for (const field of [
    "name",
    "givenName",
    "familyName",
    "picture",
    "avatarKey",
  ])
    expect(row).not.toHaveProperty(field);
});
