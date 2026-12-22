import { afterAll, describe, expect, test } from "bun:test";
import { roomsKit } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { audienceOf } from "./calls.rooms.utils";

const kit = roomsKit();
afterAll(kit.cleanUp);

describe("audienceOf", () => {
  test("a group's members, a channel's Cercle members, nobody else", async () => {
    const [a, b] = [kit.member(), kit.member()];
    const g = await kit.group([a, b], [b]);
    expect(await audienceOf(appMongo, g)).toEqual({
      members: [a, b],
      mutedBy: [b],
    });
    const { id } = await kit.channel([a, b]);
    expect(await audienceOf(appMongo, id)).toEqual({
      members: [a, b],
      mutedBy: [],
    });
    expect(await audienceOf(appMongo, "000000000000000000000000")).toEqual({
      members: [],
      mutedBy: [],
    });
  });
});
