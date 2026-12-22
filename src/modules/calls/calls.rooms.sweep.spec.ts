import { afterAll, describe, expect, test } from "bun:test";
import { roomsKit } from "~/call-rooms";
import { appMongo } from "../../config/db";
import { CALL_SECONDS } from "./calls.rules";

const kit = roomsKit();
const { as, at, member, group } = kit;
afterAll(kit.cleanUp);

const stored = (id: string) => appMongo.db.callRooms.findById(id);

describe("CallRoomsSweep", () => {
  test("drops who went silent, then ends the empty room", async () => {
    at(0);
    const [a, b] = [member(), member()];
    const g = await group([a, b]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await as(b).join(id);
    at(60);
    await as(a).ping(id);
    at(95);
    await kit.sweep().tick();
    expect((await stored(id))?.present).toEqual([a]);
    expect(kit.closed).toContainEqual({
      room: `r-${id}`,
      participant: `u-${b}`,
    });
    at(200);
    await kit.sweep().tick();
    expect(await stored(id)).toMatchObject({
      state: "ENDED",
      endReason: "EMPTY",
    });
  });

  test("ends a room past the relay's longest session", async () => {
    at(0);
    const [a] = [member()];
    const g = await group([a]);
    const id = String((await as(a).start(g, "AUDIO")).room._id);
    await appMongo.db.callRooms.raw.updateOne(
      { conversationId: g },
      { $set: { createdAt: new Date(Date.now() - (CALL_SECONDS + 1) * 1000) } },
    );
    await kit.sweep().tick();
    expect(await stored(id)).toMatchObject({
      state: "ENDED",
      endReason: "EXPIRED",
      present: [],
    });
  });
});
