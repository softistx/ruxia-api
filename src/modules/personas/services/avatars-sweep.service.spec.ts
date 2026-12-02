import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { appMongo } from "../../../config/db";
import { avatarPlaces } from "../personas.media";
import { AvatarsSweep } from "./avatars-sweep.service";

const owner = "0190b1c0-0000-7000-8000-000000000001";
const removed: string[] = [];
const logs: string[] = [];
let failOn: string | undefined;
const sweep = new AvatarsSweep(
  appMongo,
  {
    delete: async ({ key }) => {
      if (key === failOn) throw new Error("bucket down");
      removed.push(key);
    },
  },
  (message) => logs.push(message),
);
const claims = appMongo.db.personaAvatars.raw;
const past = new Date(Date.now() - 48 * 60 * 60 * 1000);
const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

// An upload recorded `createdAt` ago.
async function upload(createdAt = past) {
  const key = crypto.randomUUID();
  await appMongo
    .as(owner)
    .db.personaAvatars.create({ _id: key, ownerId: owner });
  await claims.updateOne({ _id: key }, { $set: { createdAt } });
  return key;
}

beforeEach(async () => {
  removed.length = 0;
  logs.length = 0;
  failOn = undefined;
  await claims.deleteMany({});
  await appMongo.db.personas.raw.deleteMany({});
});

describe("AvatarsSweep", () => {
  test("removes an old upload nothing carries, with its three renditions", async () => {
    const key = await upload();
    expect(await sweep.sweepUnlinked(cutoff)).toBe(1);
    expect(await claims.countDocuments({ _id: key })).toBe(0);
    expect(removed.sort()).toEqual(
      avatarPlaces(key)
        .map((place) => place.key)
        .sort(),
    );
  });

  test("keeps an upload still inside the grace", async () => {
    const key = await upload(new Date());
    expect(await sweep.sweepUnlinked(cutoff)).toBe(0);
    expect(await claims.countDocuments({ _id: key })).toBe(1);
    expect(removed).toEqual([]);
  });

  test("never removes a key a persona carries, as avatar, cover, background or gallery, deleted or not", async () => {
    const avatar = await upload();
    const cover = await upload();
    const background = await upload();
    const picture = await upload();
    const gone = await upload();
    const free = await upload();
    const persona = (extra: object) =>
      appMongo.as(owner).db.personas.create({
        ownerId: owner,
        name: "P",
        defaultModelId: "claude-sonnet-5-5",
        visibility: "private",
        ...extra,
      });
    await persona({ avatarKey: avatar, coverKey: cover });
    await persona({
      chatBackgroundKey: background,
      gallery: [
        {
          id: crypto.randomUUID(),
          key: picture,
          caption: "",
          sensitive: false,
        },
      ],
    });
    const deleted = await persona({ avatarKey: gone });
    await appMongo.as(owner).db.personas.delete(deleted._id);
    expect(await sweep.sweepUnlinked(cutoff)).toBe(1);
    expect(await claims.countDocuments({ _id: free })).toBe(0);
    expect(await claims.countDocuments({})).toBe(5);
    expect(removed.every((name) => name.includes(free))).toBe(true);
  });

  test("keeps a key a conversation's snapshot of its persona carries", async () => {
    const snapshot = await upload();
    const thread = await appMongo.as(owner).db.conversations.create({
      ownerId: owner,
      personaId: new ObjectId(),
      personaSnapshot: { name: "Sage", avatarKey: snapshot },
      modelId: "claude-sonnet-5-5",
      lastMessageAt: new Date(),
    });
    expect(await sweep.sweepUnlinked(cutoff)).toBe(0);
    expect(await claims.countDocuments({ _id: snapshot })).toBe(1);
    await appMongo.db.conversations.raw.deleteOne({ _id: thread._id });
  });

  test("a file that cannot be removed is logged and the sweep goes on", async () => {
    const key = await upload();
    failOn = avatarPlaces(key)[0]?.key;
    expect(await sweep.sweepUnlinked(cutoff)).toBe(1);
    expect(logs).toEqual([`avatar file not removed: Error ${failOn}`]);
    expect(removed).toHaveLength(2);
  });

  test("goes through more uploads than one page", async () => {
    for (let i = 0; i < 3; i += 1) await upload();
    expect(await sweep.sweepUnlinked(cutoff)).toBe(3);
  });
});
