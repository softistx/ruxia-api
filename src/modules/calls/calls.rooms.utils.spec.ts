import { afterAll, describe, expect, test } from "bun:test";
import { roomsKit } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { participantOf } from "../voice/voice.rules";
import { audienceOf, leaveRoomsOf } from "./calls.rooms.utils";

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

const roomOf = (conversationId: string) =>
  appMongo.db.callRooms.findFirst({ conversationId });

describe("leaveRoomsOf", () => {
  test("closes the leaver's sessions, tells them and the others, and ends the call with the last one", async () => {
    const [a, b] = [kit.member(), kit.member()];
    const g = await kit.group([a, b]);
    const id = String((await kit.as(a).start(g, "AUDIO")).room._id);
    await kit.as(b).join(id);
    const heardByA = kit.heard(a);
    const heardByB = kit.heard(b);
    await appMongo.db.groups.raw.updateOne({ _id: g }, {
      $pull: { members: { memberId: b } },
    } as never);

    await leaveRoomsOf(kit.ports, { conversationId: g }, b);
    await Bun.sleep(5);
    heardByA.stop();
    heardByB.stop();
    expect((await roomOf(g))?.present).toEqual([a]);
    expect(kit.closed).toContainEqual({
      room: `r-${id}`,
      participant: participantOf(b),
    });
    expect(kit.withdrawn).toContainEqual({
      type: "group-call",
      to: b,
      conversationId: g,
      cercleId: null,
    });
    for (const listening of [heardByA, heardByB]) {
      expect(
        listening.seen.map((e) => e.type === "room" && [e.change, e.memberId]),
      ).toEqual([["left", b]]);
    }

    await leaveRoomsOf(kit.ports, { conversationId: g }, a);
    expect(await roomOf(g)).toMatchObject({ state: "ENDED", present: [] });
  });

  test("takes a member out of the calls of a Cercle's channels, and leaves a call they are not in", async () => {
    const [a, b] = [kit.member(), kit.member()];
    const { cercleId, id: channelId } = await kit.channel([a, b]);
    const id = String((await kit.as(a).start(channelId, "AUDIO")).room._id);
    const heardByA = kit.heard(a);
    await leaveRoomsOf(kit.ports, { cercleId }, b);
    await Bun.sleep(5);
    expect(heardByA.seen).toEqual([]);
    expect(kit.closed).not.toContainEqual({
      room: `r-${id}`,
      participant: participantOf(b),
    });
    heardByA.stop();

    await leaveRoomsOf(kit.ports, { cercleId }, a);
    expect(await roomOf(channelId)).toMatchObject({ state: "ENDED" });
  });
});
