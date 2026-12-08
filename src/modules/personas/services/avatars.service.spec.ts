import { beforeAll, describe, expect, test } from "bun:test";
import { appMongo } from "../../../config/db";
import { AvatarsService } from "./avatars.service";

const adults = new Set<string>();
let teamAllows = true;
const avatars = new AvatarsService(appMongo, {
  allowed: async () => teamAllows,
  confirmedBy: async (id) => adults.has(id),
  companionsOpen: () => true,
});
const owner = "0190b1c0-0000-7000-8000-000000000001";
const other = "0190b1c0-0000-7000-8000-000000000002";

beforeAll(async () => {
  await appMongo.db.personas.raw.deleteMany({});
});

const persona = (
  avatarKey: string,
  visibility: "private" | "team",
  mature = false,
) =>
  appMongo.as(owner).db.personas.create({
    ownerId: owner,
    name: "P",
    avatarKey,
    defaultModelId: "claude-sonnet-5-5",
    visibility,
    mature,
    ...(mature && { age: 30 }),
  });

describe("AvatarsService", () => {
  test("an upload is its uploader's alone until a persona carries it", async () => {
    const key = crypto.randomUUID();
    await avatars.record(owner, key);
    expect(await avatars.uploadedBy(owner, key)).toBe(true);
    expect(await avatars.uploadedBy(other, key)).toBe(false);
    expect(await avatars.mayRead(owner, key, false)).toBe(true);
    expect(await avatars.mayRead(other, key, false)).toBe(false);
  });

  test("a key nobody uploaded is read by nobody", async () => {
    const key = crypto.randomUUID();
    expect(await avatars.uploadedBy(owner, key)).toBe(false);
    expect(await avatars.mayRead(owner, key, false)).toBe(false);
  });

  test("a PRIVATE persona's avatar stays its owner's, a TEAM one's is the team's, deleted or not", async () => {
    const hidden = crypto.randomUUID();
    const shared = crypto.randomUUID();
    await persona(hidden, "private");
    const team = await persona(shared, "team");
    expect(await avatars.mayRead(owner, hidden, false)).toBe(true);
    expect(await avatars.mayRead(other, hidden, false)).toBe(false);
    expect(await avatars.mayRead(other, shared, false)).toBe(true);
    await appMongo.as(owner).db.personas.delete(team._id);
    expect(await avatars.mayRead(other, shared, false)).toBe(true);
  });

  test("a mature TEAM persona's avatar is read only by a member who may open it", async () => {
    const key = crypto.randomUUID();
    await persona(key, "team", true);
    adults.add(other);
    adults.add(owner);
    teamAllows = true;
    expect(await avatars.mayRead(owner, key, false)).toBe(true);
    expect(await avatars.mayRead(other, key, false)).toBe(true);
    const stranger = "0190b1c0-0000-7000-8000-000000000003";
    expect(await avatars.mayRead(stranger, key, false)).toBe(false);
    teamAllows = false;
    expect(await avatars.mayRead(other, key, false)).toBe(false);
    // The owner's files follow the same gate: a team that forbids mature
    // personas serves none of them.
    expect(await avatars.mayRead(owner, key, false)).toBe(false);
    teamAllows = true;
  });

  test("a member of a group a persona was invited into reads its avatar", async () => {
    const key = crypto.randomUUID();
    const invited = await persona(key, "private");
    const member = "0190b1c0-0000-7000-8000-000000000004";
    expect(await avatars.mayRead(member, key, false)).toBe(false);
    await appMongo.as(owner).db.groups.create({
      _id: crypto.randomUUID(),
      name: "G",
      members: [
        { memberId: owner, role: "ADMIN", joinedAt: new Date() },
        { memberId: member, role: "MEMBER", joinedAt: new Date() },
      ],
      personas: [
        {
          personaId: String(invited._id),
          invitedBy: owner,
          respondsToAll: false,
          addedAt: new Date(),
        },
      ],
    } as never);
    expect(await avatars.mayRead(member, key, false)).toBe(true);
    await appMongo.db.groups.raw.deleteMany({});
  });

  test("a mature persona's files are refused to its owner until they confirmed, and in mode Play", async () => {
    const key = crypto.randomUUID();
    const upload = crypto.randomUUID();
    adults.delete(owner);
    await persona(key, "private", true);
    await avatars.record(owner, key);
    teamAllows = true;
    expect(await avatars.mayRead(owner, key, false)).toBe(false);
    adults.add(owner);
    expect(await avatars.mayRead(owner, key, false)).toBe(true);
    expect(await avatars.mayRead(owner, key, true)).toBe(false);
    // A plain upload no persona carries stays its uploader's, Play or not.
    await avatars.record(owner, upload);
    expect(await avatars.mayRead(owner, upload, true)).toBe(true);
  });

  test("a mature TEAM persona's cover, background and gallery files follow the same gate", async () => {
    const [cover, background, picture] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];
    await appMongo.as(owner).db.personas.create({
      ownerId: owner,
      name: "M",
      defaultModelId: "claude-sonnet-5-5",
      visibility: "team",
      mature: true,
      age: 30,
      coverKey: cover,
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
    const confirmed = "0190b1c0-0000-7000-8000-000000000004";
    const unconfirmed = "0190b1c0-0000-7000-8000-000000000005";
    adults.add(confirmed);
    adults.add(owner);
    teamAllows = true;
    for (const key of [cover, background, picture]) {
      expect(await avatars.mayRead(owner, key, false)).toBe(true);
      expect(await avatars.mayRead(confirmed, key, false)).toBe(true);
      expect(await avatars.mayRead(unconfirmed, key, false)).toBe(false);
    }
  });
});
