import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { noWebhookEvents } from "~/webhooks";
import { quietLive } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import { noWavix, type WavixPorts } from "../voice/voice.wavix";
import { participantKey } from "./integration.calls.rules";
import { IntegrationCallsService } from "./integration.calls.service";
import type { IntegrationViewer } from "./integration.service";

const app: IntegrationViewer = {
  appId: `test-class-${crypto.randomUUID()}`,
  appName: "class",
  keyId: "0".repeat(16),
  scopes: ["calls"],
};
const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST" = "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const who = (sub: string) => ({ iss: ISS, sub });
const key = (sub: string) => participantKey(ISS, sub);
const crowd = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => person(`g${from + i}`));

const minted: Record<string, unknown>[] = [];
const wavix: WavixPorts = {
  ...noWavix,
  minter: {
    mint: async () => "agent",
    mintForTransports: async (mintInput) => {
      minted.push(mintInput as unknown as Record<string, unknown>);
      return { webtransport: "wt", websocket: "ws" };
    },
  },
  relayUrl: (room) => `https://relay.test/wavix/ruxia/${room}`,
  tokenSeconds: 60,
};
const service = new IntegrationCallsService({
  mongo: appMongo,
  wavix,
  events: noWebhookEvents,
  ...quietLive,
  now: () => new Date(),
});

const clean = () =>
  appMongo.db.integrationCalls.raw.deleteMany({ appId: app.appId });
beforeEach(async () => {
  minted.length = 0;
  await clean();
});
afterAll(clean);

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
  return undefined;
};

let n = 0;
const classCall = (participants = [person("teacher", "HOST"), person("kid")]) =>
  service.create(app, {
    namespace: "school",
    ref: `class-${++n}`,
    kind: "VIDEO",
    mode: "CLASS",
    participants,
  });

describe("creating a class", () => {
  test("one host alone is a class of 1, 250 people fit, 251 do not", async () => {
    expect((await classCall([person("t", "HOST")])).participants).toHaveLength(
      1,
    );
    const full = await classCall([person("t", "HOST"), ...crowd(249)]);
    expect(full.mode).toBe("CLASS");
    expect(full.participants).toHaveLength(250);
    expect(await codeOf(classCall([person("t", "HOST"), ...crowd(250)]))).toBe(
      "integration.errors.invalid-class-participants",
    );
  });

  test("a class without a host or with a repeat is refused with its own code", async () => {
    expect(await codeOf(classCall(crowd(3)))).toBe(
      "integration.errors.invalid-class-participants",
    );
    expect(
      await codeOf(classCall([person("t", "HOST"), person("t", "HOST")])),
    ).toBe("integration.errors.invalid-class-participants");
  });

  test("a call made without a mode is a meeting, still 2 to 8", async () => {
    const meeting = await service.create(app, {
      namespace: "school",
      ref: "meeting",
      kind: "AUDIO",
      participants: [person("a", "HOST"), person("b")],
    });
    expect(meeting.mode).toBe("MEETING");
    expect(
      await codeOf(
        service.create(app, {
          namespace: "school",
          ref: "big",
          kind: "AUDIO",
          participants: [person("a", "HOST"), ...crowd(8)],
        }),
      ),
    ).toBe("integration.errors.invalid-participants");
  });
});

describe("joining a class", () => {
  test("a host publishes camera and screen and hears the room", async () => {
    const call = await classCall();
    const join = await service.join(app, String(call._id), ISS, "teacher");
    expect(join.publish).toEqual(["AUDIO", "VIDEO", "SCREEN"]);
    expect(join.screenUser).toBe(`${key("teacher")}-screen`);
    expect(join.peerUsers).toEqual([key("kid")]);
    expect(minted.at(-1)).toMatchObject({
      pubs: [key("teacher"), `${key("teacher")}-screen`],
      subs: ["*"],
    });
  });

  test("a guest publishes nothing and hears the hosts only", async () => {
    const call = await classCall();
    const join = await service.join(app, String(call._id), ISS, "kid");
    expect(join.publish).toEqual([]);
    expect(join.screenUser).toBeNull();
    expect(join.peerUsers).toEqual([key("teacher")]);
    expect(minted.at(-1)).toMatchObject({
      pubs: [],
      subs: [key("teacher"), `${key("teacher")}-screen`],
    });
  });
});

describe("changing the roster", () => {
  test("people are added all or nothing, and a listed one can then join", async () => {
    const call = await classCall();
    const id = String(call._id);
    const more = await service.addParticipants(app, id, crowd(3));
    expect(more.participants).toHaveLength(5);
    expect(
      await codeOf(
        service.addParticipants(app, id, [person("new"), person("kid")]),
      ),
    ).toBe("integration.errors.invalid-class-participants");
    expect((await service.find(app, id)).participants).toHaveLength(5);
    expect((await service.join(app, id, ISS, "g0")).publish).toEqual([]);
  });

  test("adding past 250 or twice the same person is refused", async () => {
    const call = await classCall([person("t", "HOST"), ...crowd(240)]);
    const id = String(call._id);
    expect(
      await codeOf(service.addParticipants(app, id, crowd(10, 1000))),
    ).toBe("integration.errors.invalid-class-participants");
    expect(
      await codeOf(
        service.addParticipants(app, id, [person("x"), person("x")]),
      ),
    ).toBe("integration.errors.invalid-class-participants");
    expect(
      await codeOf(service.addParticipants(app, id, crowd(9, 1000))),
    ).toBeUndefined();
  });

  test("removing takes people out, and they can no longer join", async () => {
    const call = await classCall();
    const id = String(call._id);
    const left = await service.removeParticipants(app, id, [who("kid")]);
    expect(left.participants.map((p) => p.sub)).toEqual(["teacher"]);
    expect(await codeOf(service.join(app, id, ISS, "kid"))).toBe(
      "integration.errors.not-participant",
    );
  });

  test("removal is all or nothing, refuses strangers and repeats", async () => {
    const call = await classCall();
    const id = String(call._id);
    expect(
      await codeOf(
        service.removeParticipants(app, id, [who("kid"), who("ghost")]),
      ),
    ).toBe("integration.errors.invalid-call-people");
    expect(
      await codeOf(
        service.removeParticipants(app, id, [who("kid"), who("kid")]),
      ),
    ).toBe("integration.errors.invalid-call-people");
    expect(await codeOf(service.removeParticipants(app, id, []))).toBe(
      "integration.errors.invalid-call-people",
    );
    expect((await service.find(app, id)).participants).toHaveLength(2);
  });

  test("the last host cannot be removed, another host's removal is fine", async () => {
    const call = await classCall([
      person("t1", "HOST"),
      person("t2", "HOST"),
      person("kid"),
    ]);
    const id = String(call._id);
    expect(
      await codeOf(service.removeParticipants(app, id, [who("t1"), who("t2")])),
    ).toBe("integration.errors.last-host");
    expect(
      await codeOf(service.removeParticipants(app, id, [who("t1")])),
    ).toBeUndefined();
    expect(await codeOf(service.removeParticipants(app, id, [who("t2")]))).toBe(
      "integration.errors.last-host",
    );
  });

  test("a meeting, an ended class and another app's call are refused", async () => {
    const meeting = await service.create(app, {
      namespace: "school",
      ref: "m",
      kind: "AUDIO",
      participants: [person("a", "HOST"), person("b")],
    });
    expect(
      await codeOf(
        service.addParticipants(app, String(meeting._id), [person("c")]),
      ),
    ).toBe("integration.errors.not-class-call");
    expect(
      await codeOf(
        service.removeParticipants(app, String(meeting._id), [who("b")]),
      ),
    ).toBe("integration.errors.not-class-call");
    const call = await classCall();
    const id = String(call._id);
    expect(
      await codeOf(
        service.addParticipants({ ...app, appId: "other" }, id, [person("c")]),
      ),
    ).toBe("integration.errors.call-not-found");
    await service.end(app, id);
    expect(await codeOf(service.addParticipants(app, id, [person("c")]))).toBe(
      "integration.errors.call-ended",
    );
    expect(
      await codeOf(service.removeParticipants(app, id, [who("kid")])),
    ).toBe("integration.errors.call-ended");
  });
});

describe("the configured class ceiling", () => {
  test("creating and adding stop at it", async () => {
    const small = new IntegrationCallsService({
      mongo: appMongo,
      wavix,
      events: noWebhookEvents,
      ...quietLive,
      classMax: 3,
      now: () => new Date(),
    });
    const make = (participants: ReturnType<typeof person>[]) =>
      small.create(app, {
        namespace: "school",
        ref: `cap-${++n}`,
        kind: "VIDEO",
        mode: "CLASS",
        participants,
      });
    expect(await codeOf(make([person("t", "HOST"), ...crowd(3)]))).toBe(
      "integration.errors.invalid-class-participants",
    );
    const call = await make([person("t", "HOST"), ...crowd(1)]);
    const id = String(call._id);
    expect(await codeOf(small.addParticipants(app, id, crowd(2, 50)))).toBe(
      "integration.errors.invalid-class-participants",
    );
    const grown = await small.addParticipants(app, id, crowd(1, 50));
    expect(grown.participants).toHaveLength(3);
  });
});
