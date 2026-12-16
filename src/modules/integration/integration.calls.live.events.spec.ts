import { describe, expect, test } from "bun:test";
import {
  callLiveEventSchema,
  localCallLiveEvents,
} from "./integration.calls.live";
import {
  closesStream,
  endedLive,
  floorLive,
  handLive,
  messageLive,
  muteLive,
  rosterLive,
  tellLive,
} from "./integration.calls.live.events";

const at = new Date("2027-01-13T10:00:00Z");
const ada = { iss: "i", sub: "ada" };
const keyOf = (iss: string, sub: string) => `${iss}/${sub}`;
const event = (e: Parameters<typeof closesStream>[0]) =>
  closesStream(e, "i/ada", keyOf);

describe("live events", () => {
  test("each change builds its event", () => {
    expect(handLive(ada, true, at)).toMatchObject({ type: "hand", on: true });
    expect(floorLive(ada, false, ["AUDIO"], at)).toMatchObject({
      type: "floor",
      on: false,
      media: ["AUDIO"],
    });
    expect(muteLive(ada, ["VIDEO"], at)).toMatchObject({ type: "mute" });
    expect(rosterLive(ada, "added", at)).toMatchObject({ change: "added" });
    expect(endedLive("EXPIRED", at)).toEqual({
      type: "ended",
      reason: "EXPIRED",
      at: at.toISOString(),
    });
  });

  test("a chat line builds a message event that ends no stream", () => {
    const line = messageLive(
      {
        id: "m1",
        sender: { iss: "i", sub: "ada", displayName: "Ada" },
        text: "hi",
      },
      at,
    );
    expect(line).toEqual({
      type: "message",
      id: "m1",
      from: { iss: "i", sub: "ada", displayName: "Ada" },
      text: "hi",
      at: at.toISOString(),
    });
    expect(closesStream(callLiveEventSchema.parse(line), "i/ada", keyOf)).toBe(
      false,
    );
  });

  test("a stream ends with the call or with its own removal only", () => {
    const base = { change: null, iss: null, sub: null };
    expect(event({ ...base, type: "ended" })).toBe(true);
    expect(event({ ...base, type: "roster", change: "removed", ...ada })).toBe(
      true,
    );
    expect(
      event({
        ...base,
        type: "roster",
        change: "removed",
        iss: "i",
        sub: "bo",
      }),
    ).toBe(false);
    expect(event({ ...base, type: "hand", ...ada })).toBe(false);
  });

  test("a stream that cannot be told does not fail the change", async () => {
    const warned: string[] = [];
    await tellLive(
      {
        ...localCallLiveEvents(),
        publish: async () => {
          throw new Error("redis down");
        },
      },
      "c1",
      [endedLive("REQUESTED", at)],
      (message) => warned.push(message),
    );
    expect(warned).toEqual(["call live event not published: redis down"]);
  });

  test("the local events reach the stream of their call only", async () => {
    const live = localCallLiveEvents();
    const abort = new AbortController();
    const stream = live.subscribe("c1", abort.signal);
    const next = stream.next();
    await Bun.sleep(5);
    await live.publish("c2", endedLive("REQUESTED", at));
    await live.publish("c1", handLive(ada, true, at));
    expect((await next).value).toMatchObject({ type: "hand" });
    abort.abort();
  });
});
